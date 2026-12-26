// Runs every drawing path of the battlefield against a strict fake canvas: it throws on anything a browser would
// reject (bad numbers, negative radii, empty images, unknown colours) and checks that save and restore balance.
import test from 'node:test';
import assert from 'node:assert/strict';

const near0 = v => Math.abs(v) < 1e-9;
const num = (name, args) => {
  for (const a of args) if (typeof a === 'number' && !Number.isFinite(a)) throw new TypeError(`${name}(${args.join(', ')}): not finite`);
};
const COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\))$/i;
class Gradient { constructor(a) { num('gradient', a); this.stops = 0; } addColorStop(o, c) {
  if (!(o >= 0 && o <= 1)) throw new RangeError('stop ' + o);
  if (!COLOR.test(c)) throw new SyntaxError('colour ' + c); this.stops++;
} }
class Pattern { setTransform() {} }
class FakeContext {
  constructor(canvas) {
    this.canvas = canvas; this.stack = []; this.m = [1, 0, 0, 1, 0, 0]; this.calls = {}; this.log = null; this.a = 1; this.fs = this.ss = '#000000';
    this.lw = 1; this.path = 0; this.globalCompositeOperation = 'source-over'; this.font = '10px sans-serif'; this.textAlign = 'start';
    this.textBaseline = 'alphabetic'; this.lineCap = 'butt'; this.lineJoin = 'miter'; this.imageSmoothingEnabled = true; this.letterSpacing = '0px';
    this.dash = [];
  }
  style(v) {
    if (typeof v === 'string' ? !COLOR.test(v) : !(v instanceof Gradient || v instanceof Pattern)) throw new SyntaxError('style ' + v);
    return v;
  }
  get globalAlpha() { return this.a; }
  set globalAlpha(v) { num('globalAlpha', [v]); if (v < -1e-6 || v > 1 + 1e-6) throw new RangeError('alpha ' + v); this.a = v; }
  get fillStyle() { return this.fs; } set fillStyle(v) { this.fs = this.style(v); } get strokeStyle() { return this.ss; }
  set strokeStyle(v) { this.ss = this.style(v); }
  get lineWidth() { return this.lw; } set lineWidth(v) { num('lineWidth', [v]); if (!(v > 0)) throw new RangeError('lineWidth ' + v); this.lw = v; }
  hit(name, args) {
    num(name, args); this.calls[name] = (this.calls[name] || 0) + 1;
    if (this.log) this.log.push(name + args.map(a => (typeof a === 'number' ? a.toFixed(2) : '')).join(','));
  }
  save() {
    this.stack.push({ m: this.m, a: this.a, fs: this.fs, ss: this.ss, lw: this.lw, o: this.globalCompositeOperation, f: this.font, d: this.dash,
      ta: this.textAlign, tb: this.textBaseline });
  }
  restore() {
    const s = this.stack.pop(); if (!s) throw new Error('restore without save'); this.m = s.m; this.a = s.a; this.fs = s.fs; this.ss = s.ss;
    this.lw = s.lw; this.globalCompositeOperation = s.o; this.font = s.f; this.dash = s.d; this.textAlign = s.ta; this.textBaseline = s.tb;
  }
  getTransform() { const [a, b, c, d, e, f] = this.m; return { a, b, c, d, e, f }; }
  setTransform(...m) { num('setTransform', m); this.m = m; }
  translate(x, y) { num('translate', [x, y]); const m = this.m; this.m = [m[0], m[1], m[2], m[3], m[4] + x * m[0], m[5] + y * m[3]]; }
  scale(x, y) { num('scale', [x, y]); const m = this.m; this.m = [m[0] * x, m[1], m[2], m[3] * y, m[4], m[5]]; } rotate(a) { num('rotate', [a]); }
  beginPath() { this.path = 0; } setLineDash(d) { num('setLineDash', d); if (d.some(v => v < 0)) throw new RangeError('dash'); this.dash = d; }
  ellipse(x, y, rx, ry, ...r) {
    if (rx < 0 || ry < 0) throw new RangeError('ellipse radius'); this.path++; this.hit('ellipse', [x, y, rx, ry, ...r]);
  }
  arc(x, y, r, a, b) { if (r < 0) throw new RangeError('arc radius'); this.path++; this.hit('arc', [x, y, r, a, b]); }
  measureText(s) { return { width: String(s).length * 6 }; }
  fillText(s, x, y) {
    assert.equal(typeof s, 'string'); assert.ok(!/undefined|NaN|null|\u2014/.test(s), 'bad text: ' + s); (this.texts ||= []).push(s);
    this.hit('fillText', [x, y]);
  }
  drawImage(im, ...a) {
    if (!im || !(im.width > 0) || !(im.height > 0)) throw new Error('InvalidStateError: empty image');
    if (![2, 4, 8].includes(a.length)) throw new TypeError('drawImage'); this.hit('drawImage', a);
  }
  createImageData(w, h) {
    if (!(w > 0 && h > 0 && Number.isInteger(w) && Number.isInteger(h))) throw new RangeError(`createImageData ${w}x${h}`);
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  }
  putImageData(d, x, y) { this.hit('putImageData', [x, y]); this.last = d; this.canvas.puts = (this.canvas.puts || 0) + 1; }
  createLinearGradient(...a) { return new Gradient(a); }
  createRadialGradient(...a) { if (a[2] < 0 || a[5] < 0) throw new RangeError('radius'); return new Gradient(a); }
  createPattern(im) { if (!im.width) throw new Error('pattern'); return new Pattern(); }
}
for (const n of ['moveTo', 'lineTo', 'quadraticCurveTo', 'bezierCurveTo', 'rect', 'closePath', 'fill', 'stroke', 'clip', 'fillRect', 'strokeRect',
  'clearRect', 'strokeText', 'roundRect'])
  FakeContext.prototype[n] = function (...a) { this.hit(n, a); };
class FakeCanvas { constructor() { this._w = 300; this._h = 150; } get width() { return this._w; } set width(v) {
  assert.ok(Number.isInteger(v) && v >= 0 && v < 9000, 'canvas width ' + v); this._w = v;
} get height() { return this._h; } set height(v) {
  assert.ok(Number.isInteger(v) && v >= 0 && v < 9000, 'canvas height ' + v); this._h = v;
} getContext() { return (this.ctx ||= new FakeContext(this)); } }
globalThis.document = { createElement: () => new FakeCanvas() };

const { pencilLine, pencilCircle, pencilText, pencilArrowHead } = await import('../src/render/pencil.js');
const { SpriteBank, SYMBOLS, symbolFor, poseOf, strokeSymbol } = await import('../src/render/sprites.js');
const { Terrain, daylight, dustAt, openingTiles } = await import('../src/render/terrain.js');
const { Effects, warmEffects } = await import('../src/render/effects.js');
const { BattleView } = await import('../src/render/battleView.js');
const { ageShort } = await import('../src/render/lastseen.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { T } = await import('../src/data/tiles.js');
const { UNIT_TYPES } = await import('../src/data/units.js');
const { Recorder, sampleReplay, changesBy, groundAfter } = await import('../src/tactical/replay.js');

const screen = (w = 1440, h = 900) => { const c = new FakeCanvas(); c.width = w; c.height = h; return c.getContext('2d'); };
const makeView = o => ({ selected: new Set(), hoverSquad: null, hoverContact: null, armed: null, armedSupport: null, drag: null,
  mouse: { sx: 700, sy: 400 }, planning: false, time: 0, dpr: 1, ...o });

// A small map with every kind of tile on it.
function sampleMap(kind = 'village', biome = 'temperate') {
  const m = new BattleMap(96, 64); m.kind = kind; m.biome = biome; m.seed = 11;
  const put = (x, y, w, h, t) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (m.inside(i, j)) m.tiles[m.idx(i, j)] = t; };
  put(0, 30, 96, 7, T.ROAD); put(44, 0, 6, 64, T.ROAD); put(0, 56, 96, 6, T.WATER); put(44, 56, 6, 6, T.BRIDGE); put(2, 2, 22, 14, T.CROPS);
  put(70, 2, 24, 20, T.DIRT); put(50, 38, 18, 16, T.PAVEMENT); put(74, 40, 18, 14, T.CONCRETE); put(2, 44, 12, 8, T.SAND);
  const house = (id, x, y, w, h, name) => {
    m.buildings.push({ id, x, y, w, h, name, floors: 1 + id % 3, roof: id * 1234 }); put(x, y, w, h, T.FLOOR);
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        m.building[m.idx(i, j)] = id; if (i === x || j === y || i === x + w - 1 || j === y + h - 1) m.tiles[m.idx(i, j)] = T.WALL;
      }
    m.tiles[m.idx(x + 2, y)] = T.WINDOW; m.tiles[m.idx(x, y + 2)] = T.WINDOW; m.tiles[m.idx(x + 3, y + h - 1)] = T.DOOR;
  };
  house(0, 28, 4, 14, 11, 'the church'); house(1, 54, 8, 9, 9, null); house(2, 54, 41, 12, 9, 'the bakery'); house(3, 78, 24, 16, 5, 'the barn');
  put(76, 42, 6, 3, T.CONTAINER); put(84, 42, 3, 6, T.CONTAINER);
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (i * i + j * j < 6) put(88 + i, 51 + j, 1, 1, T.CONTAINER);
  put(16, 46, 4, 2, T.WRECK); put(20, 50, 2, 2, T.WRECK); put(21, 51, 2, 2, T.WRECK);
  put(26, 40, 10, 1, T.HEDGE); put(26, 42, 10, 1, T.LOWWALL); put(26, 44, 8, 1, T.SANDBAG); put(38, 40, 1, 6, T.SANDBAG);
  for (let k = 0; k < 8; k++) put(28 + k, 46 + (k >> 1), 1, 1, T.FENCE); put(8, 38, 3, 3, T.CRATER); put(14, 40, 2, 2, T.RUBBLE);
  put(60, 16, 1, 1, T.BREACH);
  for (let k = 0; k < 26; k++) put((k * 37) % 40 + 1, 17 + (k * 13) % 12, 1, 1, k % 4 ? T.TREE : T.BUSH);
  m.objectives = [{ id: 'o1', name: 'The church', x: 35, y: 10, r: 9 }]; m.zones = { west: { x: 0, y: 0, w: 20, h: 64 } };
  m.places = [{ name: 'the bridge', x: 47, y: 59, r: 5 }];
  m.features = [{ type: 'rail', pts: [[0, 20], [96, 20]], width: 3 }, { type: 'runway', pts: [[0, 47], [96, 47]], width: 12 },
    { type: 'river', pts: [[0, 59], [96, 59]], width: 6 }];
  return m;
}
// quick: whatever this computer is worth. A busy one counts as slow, and paints in another way than `puts` counts.
const settle = (t, quick) => { let n = 0; while (!t.ready) { if (quick) t.pace = 0; t.update(20, null, 1); assert.ok(n++ < 5000, 'terrain never finished'); } return t; };

// A battle object in the shape of the contract, with every state the drawing code can meet.
function sampleBattle(map = sampleMap()) {
  const b = { spec: { hour: 21, kind: map.kind, biome: map.biome, entry: { blue: 'west', red: 'east' } }, map, time: 100, phase: 'live', squads: [],
    soldiers: [], vehicles: [], projectiles: [], drones: [], wind: { x: 0.6, y: 0.2 }, visible: { blue: new Set(), red: new Set() },
    sides: { blue: { contacts: [], support: 50, pendingSupport: [{ kind: 'artillery', x: 60, y: 30, eta: 9.2 },
    { kind: 'smoke', x: 40, y: 34, eta: 0 }, { kind: 'recon', x: 20, y: 20, eta: 3 }, { kind: 'airstrike', x: 80, y: 20, eta: 30 }],
    forceMorale: 80 }, red: { contacts: [] } }, objectives: [{ id: 'o1', name: 'The church', x: 35, y: 10, r: 9, owner: 'red', progress: -1 },
    { id: 'o2', name: 'The mill', x: 60, y: 45, r: 8, owner: null, progress: 0.4 }, { id: 'o3', name: 'The bridge', x: 47, y: 58, r: 8, owner: 'blue',
    progress: -0.2 }] };
  b.squad = id => b.squads.find(s => s.id === id) || null; b.soldier = id => b.soldiers.find(s => s.id === id) || null;
  b.vehicle = id => b.vehicles.find(s => s.id === id) || null; b.squadsOf = side => b.squads.filter(s => s.side === side); b.visAt = x => x < 60;
  const stat = ['ready', 'moving', 'firing', 'pinned', 'shaken', 'refusing', 'broken', 'waiting', 'reloading', 'out', 'destroyed'],
    orders = ['move', 'fast', 'sneak', 'fire', 'smoke', 'defend', 'ambush', 'hold', 'retreat'],
    states = ['ok', 'pinned', 'panicked', 'broken', 'surrendered', 'down', 'dead', 'gone'], stances = ['stand', 'crouch', 'prone'];
  Object.entries(UNIT_TYPES).forEach(([type, def], n) => {
    for (const side of def.sides) {
      const id = `${side}-${type}`, x = 6 + (n * 17) % 84, y = 6 + (n * 23) % 50, k = b.squads.length;
      const q = { id, side, type, def, kind: def.kind, name: `Viper ${n}`, soldierIds: [], vehicleId: null, x, y, facing: n,
        order: { type: orders[k % 9], x: x + 20, y: y + 5, path: k % 2 ? [{ x: x + 5, y }, { x: x + 20, y: y + 5 }] : null,
        goCode: k % 3 ? null : 'A', done: k % 7 === 6, contactId: k % 4 === 3 ? 'c1' : null, facing: k % 2 ? 1 : undefined },
        queue: k % 2 ? [{ type: 'defend', x: x + 30, y, facing: 0 }, { type: 'ambush', x: x + 30, y: y + 10, goCode: 'A' }] : [],
        waiting: k % 3 === 0, status: { key: stat[k % stat.length], text: 'Pinned: machine gun, from the church' }, active: k % 13 !== 12 };
      b.squads.push(q); const men = def.kind === 'infantry' ? def.men : ['carbine', 'carbine', 'carbine'];
      men.forEach((w, i) => {
        const s = { id: `${id}-${i}`, squadId: id, side, x: x + i, y: y + (i % 2), facing: i * 1.3 - 2, stance: stances[(i + n) % 3],
          state: states[(i * 3 + k) % 8], moving: i % 2 === 0, firingUntil: i % 3 ? 0 : 200, weapon: { key: w }, crew: def.kind === 'vehicle' };
        q.soldierIds.push(s.id); b.soldiers.push(s);
      });
      if (def.vehicle) {
        const v = { id: `v-${id}`, squadId: id, side, type, x, y, heading: n, turret: n + 1, speed: 4, hp: 1, maxHp: 1,
          state: ['ok', 'immobile', 'abandoned', 'destroyed'][k % 4], weapons: def.vehicle.weapons.map(key => ({ key })) };
        q.vehicleId = v.id; b.vehicles.push(v);
      }
    }
  });
  ['infantry', 'mg', 'sniper', 'at', 'mortar', 'vehicle', 'tank', 'unknown'].forEach((kind, i) => b.sides.blue.contacts.push({ id: 'c' + i,
    side: 'blue', kind, count: i + 0.4, x: 20 + i * 9, y: 14 + i * 5, error: i * 3, confidence: 1 - i / 9, firstSeen: 0, lastSeen: 100 - i * 22,
    visible: i === 1 || i === 5, heard: i % 3 === 0, sourceSquadId: null, _truth: { squadId: null } }));
  ['rocket', 'missile', 'shell', 'indirect', 'thrown'].forEach((kind, i) => {
    for (const vis of [true, false])
      b.projectiles.push({ id: `p${i}${vis}`, kind, weapon: ['rpg', 'atgm', 'tankgun', 'mortar', 'smokeg'][i], side: vis ? 'blue' : 'red', vis, x: 30,
        y: 30 + i, z: 3, tx: 70, ty: 40, vx: 80, vy: 5, heading: 0.1, x0: 20, y0: 30, t: 0.4, time: 1.4 });
  });
  b.drones.push({ id: 'd1', side: 'blue', x: 40, y: 20, tx: 50, ty: 20, hp: 1, r: 38 }, { id: 'd2', side: 'red', x: 30, y: 25, tx: 0, ty: 0, hp: 1 },
    { id: 'd3', side: 'red', x: 80, y: 25, tx: 0, ty: 0, hp: 1 });
  for (let y = 20; y < 30; y++) for (let x = 50; x < 70; x++) map.smoke[map.idx(x, y)] = 0.8;
  return b;
}
const EVENTS = [
  ...['carbine', 'smg', 'shotgun', 'hmg', 'gpmg',
    'sniper'].map((weapon, i) => ({ t: 'shot', x: 20 + i, y: 30, tx: 60, ty: 32 + i, weapon, side: i % 2 ? 'red' : 'blue' })), { t: 'shot', x: 30,
    y: 30, tx: 30, ty: 30, weapon: 'rifle', side: 'red' },
  ...['rpg', 'atgm', 'tankgun', 'autocannon', 'mortar', 'smokeshell', 'frag',
    'charge'].map((weapon, i) => ({ t: 'launch', x: 20 + i, y: 33, tx: 70, ty: 36, weapon, side: 'blue' })), ...['he', 'frag', 'rocket', 'charge',
    'bomb', 'vehicle'].map((kind, i) => ({ t: 'explosion', x: 10 + i * 12, y: 34, r: 3 + i * 2, kind })),
  {
    t: 'explosion', x: 20, y: 58, r: 6, kind: 'he'
  }, ...[[5, 5], [30, 4], [78, 43], [20, 58], [10, 32], [5, 46]].map(([x, y]) => ({ t: 'impact', x, y })), { t: 'ricochet', x: 40, y: 40 },
    { t: 'casualty', soldierId: 'red-militia-1', side: 'red', x: 30, y: 30, fatal: true }, { t: 'casualty', soldierId: 'blue-rifle-1', side: 'blue',
    x: 31, y: 30, fatal: false },
  {
    t: 'wreck', vehicleId: 'v-red-tank', x: 50, y: 30
  }, { t: 'tile', x: 40, y: 30 }, { t: 'smoke', x: 44, y: 30, r: 6 }, { t: 'radio', side: 'blue', squadId: null, text: 'x', tone: 'info' },
    { t: 'objective', id: 'o1', owner: 'blue' }, { t: 'support', side: 'blue', kind: 'smoke', x: 1, y: 1, eta: 3 }, { t: 'reinforce', side: 'blue',
    count: 1, edge: 'west' }, { t: 'over', result: {} },
].map(e => ({ time: 100, vis: true, ...e }));

test('pencil lines sit still, accept both point formats and leave the context alone', () => {
  const run = pts => {
    const c = screen(); c.log = []; pencilLine(c, pts, { seed: 'c7', arrow: true, dash: true, halo: '#000000' }); assert.equal(c.stack.length, 0);
    assert.equal(c.a, 1); return c.log.join('|');
  };
  const a = run([[10, 10], [200, 60], [220, 300]]); assert.equal(a, run([{ x: 10, y: 10 }, { x: 200, y: 60 }, { x: 220, y: 300 }]));
  assert.ok(a.length > 200);
  const c = screen(); c.globalAlpha = 0.5; pencilLine(c, [], {}); pencilLine(c, [[1, 1]], {}); pencilLine(c, [[1, 1], [1, 1]], {});
  pencilLine(c, [[1, 1], [40, 1], [40, 30]], { closed: true, grain: false });
  pencilCircle(c, 50, 50, 0); pencilCircle(c, 50, 50, 30, { fill: true, seed: 3 }); pencilCircle(c, 50, 50, 900, { fill: '#112233', from: 0, to: 2 });
  pencilText(c, '~5', 10, 10, { halo: '#112233', weight: 'bold' }); pencilText(c, 'x', 1, 1); pencilArrowHead(c, 5, 5, 1);
  assert.equal(c.a, 0.5); assert.equal(c.stack.length, 0);
});

test('daylight changes smoothly, shadows always fall down the screen', () => {
  let last = daylight(0);
  for (let h = 0; h <= 48; h += 0.1) {
    const l = daylight(h); assert.ok(l.y > 0.5 && l.len > 0 && l.len < 2.5 && l.shade > 0 && l.night >= 0 && l.night <= 1);
    assert.ok(near0(Math.hypot(l.x, l.y) - 1)); for (let i = 0; i < 3; i++) assert.ok(Math.abs(l.tint[i] - last.tint[i]) < 14, `jump at ${h}`);
    last = l;
  }
  assert.ok(daylight(1).night === 1 && daylight(13).night === 0);
});

test('every soldier pose, weapon and vehicle state draws at every size', () => {
  const bank = new SpriteBank(daylight(9)), c = screen(); bank.begin();
  for (const side of ['blue', 'red'])
    for (const gun of ['carbine', 'rifle', 'smg', 'shotgun', 'lmg', 'gpmg', 'dmr', 'sniper', 'rpg', 'atgm', 'mortar'])
      for (const pose of ['stand', 'aim', 'walk0', 'walk3', 'run1', 'crouch', 'prone', 'crawl0', 'crawl1', 'cower', 'yield', 'down', 'dead0', 'dead1',
        'dead2'])
        bank.soldier(c, 10, 10, -7.3, 10, 1, side, gun, pose, 1);
  for (const scale of [4, 14, 24])
    for (const type of ['tank', 'ifv', 'mrap', 'technical', 'unheard-of'])
      for (const side of ['blue', 'red'])
        for (const state of ['ok', 'immobile', 'abandoned', 'destroyed']) bank.vehicle(c, 50, 50, 3, -4, scale, 2, side, type, state, 7);
  bank.drone(c, 20, 20, 5, 'red', 3); for (const k of Object.keys(SYMBOLS)) strokeSymbol(c, k, 10, 10, 8);
  for (const t of Object.keys(UNIT_TYPES)) assert.ok(SYMBOLS[symbolFor(t)], t); assert.equal(symbolFor('nonsense'), 'unknown');
  assert.equal(c.stack.length, 0);
  const first = c.calls.drawImage; bank.begin(); bank.soldier(c, 10, 10, 1, 10, 1, 'blue', 'carbine', 'stand', 0);
  assert.equal(c.calls.drawImage, first + 1);
});

test('the sprite bank keeps its memory under the cap and still draws afterwards', () => {
  const bank = new SpriteBank(daylight(9)), c = screen();
  for (let f = 0; f < 90; f++) {
    bank.begin();
    bank.vehicle(c, 0, 0, f * 0.2, f * 0.33, 24, 2, f % 2 ? 'blue' : 'red', ['tank', 'ifv'][f % 2], ['ok', 'immobile', 'abandoned'][f % 3]);
    bank.soldier(c, 0, 0, f, 24, 2, 'blue', ['lmg', 'dmr', 'smg'][f % 3], ['walk0', 'walk1', 'walk2', 'prone', 'aim'][f % 5]);
    assert.ok(bank.bytes < 90e6, `${bank.bytes}`);
  }
  bank.dispose(); assert.equal(bank.bytes, 0);
});

test('poses follow state, stance and speed', () => {
  const s = { id: 'm1', state: 'ok', stance: 'stand', firingUntil: 0, moving: false };
  assert.equal(poseOf(s, 0, 0, 5), 'stand'); assert.equal(poseOf({ ...s, firingUntil: 9 }, 0, 0, 5), 'aim');
  assert.match(poseOf(s, 1, 1.5, 5), /^walk/); assert.match(poseOf(s, 1, 4, 5), /^run/);
  assert.equal(poseOf({ ...s, stance: 'prone' }, 0, 0, 5), 'prone'); assert.match(poseOf({ ...s, stance: 'prone' }, 1, 0.5, 5), /^crawl/);
  assert.equal(poseOf({ ...s, state: 'down' }, 0, 2, 5), 'down'); assert.match(poseOf({ ...s, state: 'dead' }, 0, 2, 5), /^dead[0-2]$/);
  assert.equal(poseOf({ ...s, state: 'surrendered' }, 0, 0, 5), 'yield'); assert.equal(poseOf({ ...s, state: 'panicked' }, 0, 0, 5), 'cower');
});

test('terrain paints every kind and biome in slices, with a picture from the first frame', () => {
  for (const [kind, biome, hour] of [['village', 'temperate', 10], ['urban', 'arid', 19], ['industrial', 'boreal', 2], ['farmland', 'temperate', 6.5],
    ['airfield', 'arid', 13]]) {
    const map = sampleMap(kind, biome), t = new Terrain(map, { hour }), c = screen(), xf = { ox: 0, oy: 0, scale: 15 },
      v = { x0: 0, y0: 0, x1: 96, y1: 60 };
    t.build.next(); t.drawGround(c, xf, v, 1); assert.ok(c.calls.drawImage >= 1, 'preview'); settle(t);
    for (const scale of [0.6, 1.5, 4, 9, 15, 24]) {
      t.update(4, v, scale); t.drawGround(c, { ...xf, scale }, v, 1); t.drawCanopy(c, { ...xf, scale }, v, 1, 2);
      t.drawRoofs(c, { ...xf, scale }, v, 1, new Set([1]), 0.1);
    }
    assert.ok(t.lanes.length > 0, 'roads found');
    assert.ok(t.boxes.some(b => b.kind === 'tank') && t.boxes.some(b => b.kind === 'wreck') && t.boxes.some(b => b.kind === 'box'));
    assert.equal(c.stack.length, 0); t.dispose(); t.drawGround(c, xf, v, 1); t.update(4, v, 9);
  }
});

test('damage repaints a patch, and damage nobody can see stays off the map until somebody can', () => {
  const map = sampleMap(); let eyes = false;
  const t = settle(new Terrain(map, { hour: 10 }, { canSee: x => x < 40 || eyes }), true), v = { x0: 0, y0: 0, x1: 96, y1: 64 }, spin = () => {
    for (let i = 0; i < 60; i++) t.update(10, v, 15);
  };
  spin(); const before = t.base.puts; map.set(29, 4, T.RUBBLE); map.set(30, 5, T.CRATER); map.set(60, 9, T.RUBBLE); map.set(30, 40, T.DIRT); spin();
  assert.equal(map.dirty.length, 0); assert.ok(t.base.puts > before, 'patch painted'); assert.equal(t.known[map.idx(29, 4)], T.RUBBLE);
  assert.notEqual(t.known[map.idx(60, 9)], T.RUBBLE); assert.equal(t.hidden.size, 1);
  eyes = true; spin(); assert.equal(t.known[map.idx(60, 9)], T.RUBBLE); assert.equal(t.hidden.size, 0);
  map.set(85, 44, T.RUBBLE); map.set(17, 46, T.DIRT);
  const tree = [...map.tiles].findIndex(x => x === T.TREE); map.set(tree % map.w, (tree / map.w) | 0, T.BUSH); map.set(29, 46, T.DIRT); spin();
  assert.ok(!t.trees.has(tree));
  for (let i = 0; i < 600; i++)
    t.addDecal({ kind: ['scorch', 'blood', 'track'][i % 3], x: (i * 7) % 96, y: (i * 3) % 64, r: 2, a: 0.5, ax: 1, ay: 1, bx: 2, by: 2, w: 0.4 });
  spin(); assert.ok(t.decals.length <= 420 && t.tracks.length <= 900);
  t.addDecal({ kind: 'scorch', x: 0, y: 0, r: 9, a: 1 }); t.addDecal({ kind: 'scorch', x: 95.9, y: 63.9, r: 9, a: 1 }); spin();
});

test('a wreck tile under a vehicle is left to the vehicle sprite', () => {
  const map = sampleMap();
  const t = settle(new Terrain(map, { hour: 10 }, { isHull: (x, y) => x > 68 && x < 76 && y > 24 && y < 30 })), n = t.boxes.length;
  for (let x = 70; x < 75; x++) map.set(x, 26, T.WRECK);
  for (let i = 0; i < 30; i++) t.update(10, null, 5); assert.equal(t.boxes.length, n);
});

test('dust matches what was hit', () => {
  const m = sampleMap(); assert.ok(dustAt(m, 10, 58).water); assert.ok(dustAt(m, 77, 43).metal); assert.ok(dustAt(m, 28, 5).hard);
  assert.equal(dustAt(m, 5, 5).hard, false);
});

test('effects draw every event, hide what the player cannot see and stay under the cap', () => {
  const map = sampleMap(), b = sampleBattle(map), fx = new Effects(), c = screen(), xf = { ox: 0, oy: 0, scale: 12 }, all = () => {
    for (const l of ['ground', 'air', 'glow']) fx.draw(c, xf, l); assert.equal(c.stack.length, 0);
  };
  b.projectiles = []; b.vehicles.forEach(v => { v.speed = 0; }); map.smoke.fill(0); all(); fx.consume(EVENTS.map(e => ({ ...e, vis: false })), b);
  assert.equal(fx.live.length, 0); assert.equal(fx.marks.length, 0); assert.equal(fx.shake, 0); assert.equal(fx.fires.size, 0);
  assert.equal(fx.deadSeen.size, 0);
  for (const _ of warmEffects(map)) void _;
  fx.consume(EVENTS, b);
  assert.ok(fx.live.length > 50 && fx.marks.length > 3 && fx.fires.size > 0 && fx.deadSeen.has('red-militia-1') && fx.wreckSeen.has('v-red-tank'));
  assert.ok(fx.shake > 0 && fx.shake <= 18, `shake ${fx.shake}`);
  for (let i = 0; i < 200; i++) { fx.update(1 / 30); b.time += 1 / 30; if (i % 5 === 0) all(); } assert.ok(fx.shake < 0.1);
  assert.ok(fx.cases.length > 0);
  for (let i = 0; i < 80; i++) { fx.consume(EVENTS, b); assert.ok(fx.live.length <= 1500); } all();
  const n = fx.live.length; fx.update(0); assert.equal(fx.live.length, n); b.time = 1e4;
  for (let i = 0; i < 400; i++) fx.update(0.1); assert.equal(fx.live.length, 0, 'everything ends'); fx.clear();
});

test('smoke from the grid drifts in and clears again, projectiles leave trails only when seen', () => {
  const b = sampleBattle(), fx = new Effects(), c = screen(), xf = { ox: 0, oy: 0, scale: 10 }; fx.consume([], b);
  for (let i = 0; i < 40; i++) { b.time += 0.05; for (const p of b.projectiles) p.x += 2; fx.update(0.05); }
  assert.ok(fx.cells.length > 20); assert.deepEqual([...fx.trails.keys()].sort(), ['p0true', 'p1true']);
  const n = c.calls.drawImage || 0; fx.draw(c, xf, 'air'); assert.ok(c.calls.drawImage > n + 20); b.map.smoke.fill(0); b.projectiles = [];
  for (let i = 0; i < 200; i++) fx.update(0.05); assert.equal(fx.cells.length, 0);
});

test('the battle view draws every state at every zoom and leaves the context as it was', () => {
  for (const phase of ['deploy', 'live', 'over']) {
    const b = sampleBattle(), fx = new Effects(), view = new BattleView(b), c = screen(); b.phase = phase;
    view.draw(c, { ox: 0, oy: 0, scale: 9 }, makeView(), 0.016, fx); settle(view.terrain);
    for (const scale of [0.6, 1.6, 2.2, 5, 11, 24])
      for (const extra of [{},
        { selected: new Set(['blue-rifle', 'blue-mortar', 'blue-tank']), hoverSquad: 'blue-mg', hoverContact: 'c3', planning: true },
        { selected: new Set(['blue-command']), armed: 'fire' }, { selected: new Set(['blue-command', 'gone']), armed: 'sneak' },
        { armedSupport: 'recon' }, { armed: 'smoke', drag: { x0: 300, y0: 200, x1: 100, y1: 400 } }]) {
      c.globalAlpha = 0.6; b.time += 0.1; for (const s of b.soldiers) s.x += 0.1; fx.consume(EVENTS, b); fx.update(0.03);
      view.draw(c, { ox: 720 - 48 * scale, oy: 450 - 32 * scale, scale }, makeView(extra), 0.03, fx); assert.equal(c.stack.length, 0);
      assert.ok(near0(c.a - 0.6)); assert.equal(c.globalCompositeOperation, 'source-over');
    }
    view.draw(c, { ox: -9000, oy: 5000, scale: 8 }, makeView(), 0.016);
    view.draw(c, { ox: 0, oy: 0, scale: 8 }, makeView({ mouse: null }), 0.016, null); view.dispose();
    view.draw(c, { ox: 0, oy: 0, scale: 8 }, makeView(), 0.016, fx); assert.equal(view.pick(5, 5), null);
  }
});

test('enemies outside battle.visible.blue are never drawn, and stay as a pale shape where they were last seen', () => {
  const b = sampleBattle(), view = new BattleView(b), c = screen(), xf = { ox: 0, oy: 0, scale: 9 }, fx = new Effects(), drawn = [];
  b.visAt = () => false; b.sides.blue.contacts = [];
  view.draw(c, xf, makeView(), 0.03, fx); settle(view.terrain);
  const S = view.bank.soldier.bind(view.bank), V = view.bank.vehicle.bind(view.bank);
  view.bank.soldier = view.foes.lit.soldier = (...a) => { if (a[6] === 'red') drawn.push(a.slice(1, 3)); S(...a); };
  view.bank.vehicle = (...a) => { if (a[7] === 'red') drawn.push(a.slice(1, 3)); V(...a); };
  view.draw(c, xf, makeView(), 0.03, fx); assert.equal(drawn.length, 0);
  const e = b.soldiers.find(s => s.side === 'red' && s.state === 'ok' && !s.crew); b.visible.blue.add(e.id);
  for (let i = 0; i < 9; i++) { b.time += 0.1; view.draw(c, xf, makeView(), 0.1, fx); } assert.ok(drawn.length > 0);
  const at = [e.x * 9, e.y * 9]; b.visible.blue.clear(); e.x += 30; e.y += 9; drawn.length = 0;
  for (let i = 0; i < 30; i++) { b.time += 0.1; view.draw(c, xf, makeView(), 0.05, fx); }
  assert.equal(drawn.length, 0, 'the man himself is gone at once'); assert.equal(view.foes.pale.length, 1); const { m } = view.foes.pale[0];
  assert.ok(Math.abs(m.x * 9 - at[0]) < 1 && Math.abs(m.y * 9 - at[1]) < 1, 'his shape stays where he was last seen');
  for (let i = 0; i < 80; i++) { b.time += 0.1; view.draw(c, xf, makeView(), 0.05, fx); } assert.equal(view.foes.pale.length, 0, 'and fades');
});

test('picking finds squads, contacts, objectives and labels in screen pixels', () => {
  const b = sampleBattle(), view = new BattleView(b), c = screen(), scale = 10, xf = { ox: 100, oy: 50, scale }; assert.equal(view.pick(1, 1), null);
  b.vehicles = []; b.squads = b.squads.filter(q => q.id === 'blue-rifle'); b.soldiers = b.soldiers.filter(s => s.squadId === 'blue-rifle');
  b.soldiers.forEach((s, i) => { s.state = 'ok'; s.x = 10 + i; s.y = 50; }); Object.assign(b.squads[0], { x: 12, y: 50, active: true });
  b.sides.blue.contacts = [{ id: 'k1', kind: 'mg', count: 3, x: 80, y: 10, error: 4, confidence: 1, lastSeen: 60, visible: false, heard: false }];
  b.objectives = [{ id: 'o2', name: 'The mill', x: 60, y: 45, r: 8, owner: null, progress: 0 }];
  for (let i = 0; i < 4; i++) view.draw(c, xf, makeView(), 0.1, null); const at = (x, y) => view.pick(xf.ox + x * scale, xf.oy + y * scale);
  assert.deepEqual(at(11.2, 50.2), { kind: 'squad', id: 'blue-rifle' }); assert.deepEqual(at(80.5, 10.5), { kind: 'contact', id: 'k1' });
  assert.deepEqual(at(60, 45), { kind: 'objective', id: 'o2' }); assert.equal(at(30, 25), null);
  const label = view.hits.find(h => h.kind === 'squad'); assert.deepEqual(view.pick(label.x + 3, label.y + 3), { kind: 'squad', id: 'blue-rifle' });
});

test('labels keep clear of each other', () => {
  const b = sampleBattle(), view = new BattleView(b), c = screen(); b.sides.blue.contacts = []; b.objectives = [];
  b.squads = b.squads.filter(q => q.side === 'blue').slice(0, 6);
  b.squads.forEach((q, i) => {
    q.x = 40 + i * 0.8; q.y = 30; q.active = true; q.status = { key: 'ready', text: 'Ready' }; q.soldierIds = []; q.vehicleId = null;
  });
  for (let i = 0; i < 3; i++) view.draw(c, { ox: 200, oy: 100, scale: 9 }, makeView(), 0.05, null);
  const l = view.hits.filter(h => h.kind === 'squad'); assert.equal(l.length, 6);
  let worst = 0;
  for (const p of l)
    for (const q of l)
      if (p !== q)
        worst = Math.max(worst, Math.max(0, Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x)) * Math.max(0,
          Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y)) / (p.w * p.h));
  assert.ok(worst < 0.75, `overlap ${worst}`);
});

// A view of a quiet battle, and what the sprite bank is asked to draw of the enemy in every frame.
function watched(edit = () => {}, scale = 9) {
  const b = sampleBattle(); b.spec.hour = 12; const view = new BattleView(b), c = screen(), xf = { ox: 0, oy: 0, scale }, red = []; b.visAt = () => false;
  b.map.smoke.fill(0);
  b.sides.blue.contacts = []; b.projectiles = []; edit(b); view.draw(c, xf, makeView(), 0.03, null); settle(view.terrain);
  const S = view.bank.soldier, V = view.bank.vehicle;
  view.bank.soldier = view.foes.lit.soldier = function (...a) { if (a[6] === 'red') red.push({ x: a[1] / scale, y: a[2] / scale, pose: a[8] }); return S.apply(this, a); };
  view.bank.vehicle = function (...a) { if (a[7] === 'red') red.push({ x: a[1] / scale, y: a[2] / scale, state: a[9] }); return V.apply(this, a); };
  const run = (n = 1, dt = 0.1) => { for (let i = 0; i < n; i++) { b.time += 0.1; red.length = 0; view.draw(c, xf, makeView(), dt, null); } return red; };
  return { b, view, c, xf, run };
}
const enemy = (b, state = 'ok') => {
  const s = b.soldiers.find(q => q.side === 'red' && !q.crew); b.soldiers = b.soldiers.filter(q => q === s || q.side === 'blue');
  b.vehicles = b.vehicles.filter(v => v.side === 'blue'); Object.assign(s, { state, x: 40, y: 25, facing: 1, stance: 'stand' }); return s;
};

test('an enemy who is hit or gives up in plain sight stays on the map, as he was last seen', () => {
  for (const [state, pose] of [['down', 'down'], ['surrendered', 'yield']]) {
    const { b, run } = watched(), s = enemy(b); b.visible.blue = new Set([s.id]); assert.equal(run(5).length, 1);
    s.state = state; b.visible.blue.clear();                          // what intel does in the same tick
    let red = run(40); assert.equal(red.length, 1, state); assert.equal(red[0].pose, pose);
    s.x += 6; s.state = 'dead'; red = run(20); assert.equal(red[0].pose, pose, 'what happens to him unseen does not show');
    assert.ok(Math.abs(red[0].x - 40) < 0.1); b.visAt = x => x < 43; assert.equal(run(20).length, 0, 'somebody looked and found nobody');
    b.visAt = () => true; red = run(20); assert.match(red[0].pose, /^dead/); assert.ok(Math.abs(red[0].x - 46) < 0.1);
  }
});
test('an enemy who goes down after we lost him is not given away', () => {
  const { b, run } = watched(), s = enemy(b); b.visible.blue = new Set([s.id]); run(5); b.visible.blue.clear(); run(1); s.state = 'down';
  assert.equal(run(20).length, 0); b.visAt = () => true; assert.equal(run(20).length, 1, 'found later');
  const later = watched(), q = enemy(later.b); later.b.visible.blue = new Set([q.id]); later.run(5); later.b.time += 60; q.state = 'down'; q.x += 9;
  later.b.visible.blue.clear(); assert.equal(later.run(20).length, 0, 'nor what happened while the player was somewhere else');
});
test('an enemy vehicle left by its crew stays where it stands', () => {
  const { b, view, run } = watched(), v = b.vehicles.find(q => q.side === 'red'); enemy(b); b.vehicles = [v]; Object.assign(v, { state: 'ok', x: 40, y: 30 });
  b.visible.blue = new Set([v.id]); assert.equal(run(5).length, 1); v.state = 'abandoned'; b.visible.blue.clear();
  assert.deepEqual(run(40).map(q => q.state), ['abandoned']); assert.equal(view.cars.filter(q => !q.own).length, 0, 'and opens no roofs');
  v.state = 'destroyed'; assert.deepEqual(run(20).map(q => q.state), ['abandoned']); b.visAt = () => true; assert.deepEqual(run(20).map(q => q.state), ['destroyed']);
});
test('units keep up when every frame has a tick in it', () => {
  const { b, view, run } = watched(), s = b.soldiers.find(q => q.side === 'blue' && q.state === 'ok' && !q.crew); let lag = 0; run(3);
  for (let i = 0; i < 40; i++) { s.x += 0.6; run(1, 1 / 30); lag = Math.max(lag, Math.abs(view.motion.get(s.id).x - s.x)); } assert.ok(lag < 0.7, `${lag} m`);
});
test('smoke shows only where somebody can see it, and fills in from the edge we see', () => {
  const b = sampleBattle(), m = b.map, cloud = (x0, y0) => { for (let y = y0; y < y0 + 10; y++) for (let x = x0; x < x0 + 16; x++) m.smoke[m.idx(x, y)] = 0.8; };
  b.projectiles = []; m.smoke.fill(0); cloud(10, 10); cloud(60, 40); b.visAt = x => x > 40 && x < 63;
  const fx = new Effects(); fx.consume([], b); for (let i = 0; i < 60; i++) { b.time += 0.05; fx.update(0.05); }
  const at = (x, y) => fx.field[(y >> 1) * fx.fw + (x >> 1)]; assert.equal(at(18, 14), 0); assert.ok(at(61, 44) > 0.5); assert.ok(at(74, 44) > 0.5, 'the far side too');
  assert.ok(fx.cells.length < 60, 'hidden smoke does not count'); b.visAt = null; for (let i = 0; i < 40; i++) fx.update(0.05); assert.ok(at(18, 14) > 0.5);
});
test('a battle opened late shows only the damage somebody can see', () => {
  const b = sampleBattle(), m = b.map, view = new BattleView(b), first = m.tiles.slice(); b.visAt = x => x < 60;
  m.set(29, 4, T.RUBBLE); m.set(70, 5, T.CRATER); m.set(26, 40, T.DIRT); m.set(90, 30, T.CRATER);
  view.draw(screen(), { ox: 0, oy: 0, scale: 9 }, makeView(), 0.03, null); const t = settle(view.terrain);
  assert.equal(t.known[m.idx(29, 4)], T.RUBBLE); assert.equal(t.known[m.idx(26, 40)], T.DIRT); assert.equal(t.known[m.idx(70, 5)], T.DIRT);
  assert.equal(t.hidden.size, 2); assert.deepEqual(openingTiles(m), first); b.visAt = () => true;
  for (let i = 0; i < 40; i++) t.update(10, null, 1); assert.deepEqual(t.known, m.tiles);
});
test('an enemy nobody has reported yet can be pointed at, and gives no wrong mark', () => {
  const { b, view, c, xf } = watched(q => { q.visAt = () => true; }, 10), s = enemy(b); b.visible.blue = new Set([s.id]); b.objectives = [];
  b.squads = []; b.soldiers = [s]; b.vehicles = []; const see = list => { b.sides.blue.contacts = list; view.draw(c, xf, makeView({ hoverContact: null }), 0.05, null); return view.pick(400, 250); };
  const mark = (id, x, visible, error = 3) => ({ id, kind: 'mg', count: 3, x, y: 25, error, confidence: 1, lastSeen: 90, visible, heard: false });
  assert.deepEqual(see([]), { kind: 'contact', id: null }); assert.deepEqual(see([mark('far', 60, true)]), { kind: 'contact', id: null });
  assert.deepEqual(see([mark('old', 44, false, 1)]), { kind: 'contact', id: null }); assert.deepEqual(see([mark('old', 44, false, 1), mark('his', 46, true)]),
    { kind: 'contact', id: 'his' }); view.draw(c, xf, makeView({ hoverContact: null, armed: 'fire' }), 0.05, null);
});
test('the name of an objective stays on the screen as long as its ring does', () => {
  const { b, view, c } = watched(); b.objectives = [{ id: 'o1', name: 'The church', x: 35, y: 32, r: 12, owner: null, progress: 0.3 }];
  const badge = y => { view.draw(c, { ox: 0, oy: y - 32 * 20, scale: 20 }, makeView(), 0.03, null); return view.hits.find(h => h.kind === 'objective'); };
  assert.equal(badge(200).y, 56); assert.equal(badge(500).y, 500 - 240 - 23 - 4); const low = badge(-200); assert.ok(low.y + low.h <= 41, 'and leaves with the ring');
});
test('the arc of a defending squad turns to where the squad really looks', () => {
  const { b, view, run } = watched(), q = b.squads.find(s => s.id === 'blue-rifle'), faces = []; b.squads = [q]; const leg = view.routes.faceOf;
  Object.assign(q, { active: true, facing: 2, queue: [], settled: false, order: { type: 'defend', x: q.x + 20, y: q.y, facing: 0.5, done: false } });
  view.routes.faceOf = function (...a) { const f = leg.apply(this, a); faces.push(f); return f; };
  run(3); assert.ok(near0(faces.at(-1) - 0.5), 'as ordered while they are on their way'); q.settled = true; run(1); assert.ok(faces.at(-1) > 0.5 && faces.at(-1) < 1.6, 'smoothly');
  run(40); assert.ok(Math.abs(faces.at(-1) - 2) < 0.01, 'then where they look');
});
test('men are drawn larger in the middle distances, and picked where they stand', () => {
  const { b, view, c } = watched(), size = scale => {
    let n = 0; const S = view.bank.soldier; view.bank.soldier = function (...a) { if (!/^dead/.test(a[8])) n = a[4]; return S.apply(this, a); };
    view.draw(c, { ox: 0, oy: 0, scale }, makeView(), 0.03, null); view.bank.soldier = S; return n / view.man;
  };
  for (const s of [8, 10, 14]) assert.ok(Math.abs(size(s) - 1.15) < 0.01, `${s}`); for (const s of [3, 6, 19, 24]) assert.ok(Math.abs(size(s) - 1) < 0.01, `${s}`);
  let last = 0; for (let s = 1; s < 24; s += 0.25) { size(s); assert.ok(view.figure > last); last = view.figure; }
});
test('ages beside the shapes keep clear of every shape and of each other', () => {
  const { b, view, c } = watched(); b.squads = []; b.objectives = []; b.sides.blue.pendingSupport = [];
  b.sides.blue.contacts = [[40, 30, 2], [44, 31, 2], [42, 34, 9], [47, 28, 1], [70, 20, 15]].map(([x, y, error], i) => ({ id: 'k' + i, kind: 'infantry', count: 5, x, y, error,
    confidence: 1, lastSeen: 60, visible: false, heard: i === 2 })); b.time = 100;
  for (let i = 0; i < 5; i++) { c.texts = []; view.draw(c, { ox: 0, oy: 0, scale: 9 }, makeView({ hoverContact: 'k2' }), 0.05, null); }
  assert.equal(c.texts.filter(t => t === '40 s').length, 4, 'one with the mouse on it tells more'); assert.ok(c.texts.some(t => /^Infantry, about 5 men$/.test(t)) && c.texts.some(t => /^Heard 40 s ago.*Sure/.test(t)), c.texts.join('|')); const l = view.hits.filter(h => h.kind === 'contact'); assert.equal(l.length, 4);
  const over = (p, q) => Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x) > 1 && Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y) > 1;
  for (const p of l) { for (const q of l) assert.ok(p === q || !over(p, q), `${p.id} ${q.id}`);
    for (const [id, r] of view.foes.last.of) for (const [x, y, w, h] of view.foes.last.rooms(r)) assert.ok(!over({ ...p, x: p.x + 3, y: p.y + 3, w: p.w - 6, h: p.h - 6 }, { x, y, w, h }), `${p.id} covers ${id}`); }
});
test('the recording knows the ground at every moment, whoever empties map.dirty', () => {
  const play = drain => {
    const map = sampleMap(), b = { map, time: 0, phase: 'live', soldiers: [], vehicles: [], events: [], objectives: [{ id: 'o1', owner: 'red' }] }, rec = new Recorder(b), states = [map.tiles.slice()];
    for (let k = 1; k <= 60; k++) {
      b.time = k / 10; if (k % 7 === 0) { map.set(k, 4, T.CRATER); map.set(k + 1, 5, T.RUBBLE); } if (k % 14 === 0) map.set(k, 4, T.DIRT);
      if (k === 20) b.events.push({ t: 'casualty', x: 9, y: 9, fatal: true, time: 2 }); rec.capture(); if (drain && k % 3 === 0) map.dirty.length = 0; states.push(map.tiles.slice());
    }
    return { rec, states };
  };
  const { rec, states } = play(false), other = play(true).rec; assert.deepEqual(rec.changes, other.changes); assert.ok(rec.changes.length > 30);
  for (const k of [0, 6, 7, 13, 14, 33, 60, 21, 0]) assert.deepEqual(groundAfter(rec, changesBy(rec, k / 10)), states[k], `at ${k / 10}`);
  assert.deepEqual(rec.hits, [{ t: 2, x: 9, y: 9, fatal: true }]); assert.deepEqual(sampleReplay(rec, 0).objectives, { o1: 'red' });
});
test('the replay shows the ground of the chosen moment, forwards and backwards', () => {
  const b = sampleBattle(), m = b.map, xf = { ox: 0, oy: 0, scale: 9 }, c = screen(), first = m.tiles.slice(); b.soldiers = []; b.vehicles = []; b.events = []; b.time = 0;
  b.recorder = new Recorder(b); const view = new BattleView(b), tree = [...m.tiles].findIndex(x => x === T.TREE);
  for (let k = 1; k <= 100; k++) {
    b.time = k / 10; if (k === 30) { m.set(29, 4, T.RUBBLE); m.set(26, 40, T.DIRT); b.events.push({ t: 'explosion', x: 29, y: 4, r: 6, kind: 'he', time: 3 }); }
    if (k === 60) { m.set(tree % m.w, (tree / m.w) | 0, T.BUSH); m.set(29, 46, T.DIRT); b.events.push({ t: 'casualty', x: 60, y: 30, fatal: true, time: 6 }); } b.recorder.capture();
  }
  view.drawReplay(c, xf, sampleReplay(b.recorder, 10), {}); settle(view.terrain, true);
  const show = t => { let n = 0; do view.drawReplay(c, xf, sampleReplay(b.recorder, t), {}); while ((view.terrain.redo.size || view.terrain.unlit.size || view.terrain.jobs.length) && n++ < 4000); return view.terrain; };
  const marks = t => { let n = 0; const D = t.drawDecal; t.drawDecal = () => { n++; }; t.details(screen(), 0, 0, m.w, m.h, 8); t.drawDecal = D; return n; };
  const t = show(10); assert.deepEqual(t.known, m.tiles); assert.equal(marks(t), 2); assert.ok(!t.trees.has(tree)); const puts = t.base.puts;
  show(0); assert.deepEqual(t.known, first); assert.equal(marks(t), 0); assert.ok(t.trees.has(tree)); assert.ok(t.base.puts > puts, 'painted again');
  const fresh = settle(new Terrain(Object.assign(sampleMap(), { tiles: first }), b.spec)); for (const k of ['soft', 'hard', 'crater', 'rubble', 'flags', 'H']) assert.deepEqual(t[k], fresh[k], k);
  show(4); assert.equal(t.known[m.idx(29, 4)], T.RUBBLE); assert.ok(t.trees.has(tree)); assert.equal(marks(t), 1); show(10); assert.deepEqual(t.known, m.tiles); assert.equal(marks(t), 2);
  const still = t.base.puts; show(9.7); assert.equal(t.base.puts, still, 'standing still costs nothing');
});

test('ages are short', () => {
  assert.equal(ageShort(16), '15 s'); assert.equal(ageShort(41), '40 s'); assert.equal(ageShort(130), '2 min');
});

test('the replay draws with and without the enemy at every size', () => {
  const b = sampleBattle(), view = new BattleView(b), c = screen(), sample = { time: 30, soldiers: b.soldiers.map(s => ({ id: s.id,
    squadId: s.squadId, side: s.side, x: s.x, y: s.y, facing: s.facing, stance: s.stance, state: s.state, crew: s.crew })),
    vehicles: b.vehicles.map(v => ({ ...v })), contacts: b.sides.blue.contacts.map((k, i) => ({ id: k.id, kind: k.kind, count: k.count, x: k.x,
    y: k.y, error: k.error, confidence: k.confidence, visible: k.visible, heard: k.heard, squadId: i % 2 ? 'red-militia' : null,
    tx: i % 2 ? k.x + 20 : null, ty: i % 2 ? k.y + 6 : null })), shots: [{ x: 10, y: 10, tx: 40, ty: 20, side: 'red', age: 0.02 }, { x: 10, y: 10,
    tx: 40, ty: 20, side: 'blue', age: 0.15 }, { x: 1, y: 1, tx: 1, ty: 1, side: 'blue' }], explosions: [{ x: 30, y: 30, r: 6, kind: 'he', age: 0.1 },
    { x: 30, y: 30, r: 6, kind: 'he', age: 1.1 }, { x: 5, y: 5 }], objectives: { o1: 'blue', o2: null } };
  const red = o => {
    let n = 0; const S = view.bank.soldier; view.bank.soldier = function (...a) { if (a[6] === 'red') n++; return S.apply(this, a); };
    view.drawReplay(c, { ox: 0, oy: 0, scale: 10 }, sample, o); view.bank.soldier = S;
    return n;
  };
  view.drawReplay(c, { ox: 0, oy: 0, scale: 10 }, sample, {}); settle(view.terrain);
  for (const enemies of [true, false])
    for (const spot of [null, sample.contacts[0].id])
      for (const scale of [0.7, 2.1, 6, 20]) {
        sample.time += 0.2; view.drawReplay(c, { ox: 0, oy: 0, scale }, sample, { enemies, spot }); assert.equal(c.stack.length, 0);
      }
  assert.ok(red({ enemies: true }) > 0); assert.equal(red({ enemies: false }), 0);
  view.drawReplay(c, { ox: 0, oy: 0, scale: 5 }, null, {});
  view.drawReplay(c, { ox: 0, oy: 0, scale: 5 }, { time: 1, soldiers: [], vehicles: [], contacts: [], shots: [], explosions: [] }, {});
  view.dispose();
});

// The real simulation, when it is there.
let real = null;
try {
  real = { ...(await import('../src/tactical/battle.js')), ...(await import('../src/world/roster.js')), ...(await import('../src/core/rng.js')),
    ...(await import('../src/tactical/replay.js')) };
} catch (err) { console.log('real battle not available:', err.message); }
test('a real battle runs through the view and the replay', { skip: !real }, () => {
  const rng = new real.RNG(3), mk = (side, types) => types.map(t => real.makeSquad(rng, side, t)), spec = { id: 'b', seed: 3, territoryId: 't',
    name: 'Karford', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' },
    forces: { blue: mk('blue', ['command', 'rifle', 'assault', 'mg', 'mortar', 'drone', 'ifv', 'tank']),
    red: mk('red', ['militia', 'regular', 'mg', 'rpg', 'sniper', 'technical', 'tank']) }, supportPoints: { blue: 100, red: 60 }, supply: { blue: 1,
    red: 1 }, hour: 20.5, links: [] };
  const b = new real.Battle(spec), fx = new Effects(), view = new BattleView(b), c = screen(),
    v = makeView({ selected: new Set([b.squadsOf('blue')[1].id]) });
  view.draw(c, { ox: 0, oy: 0, scale: 5.6 }, v, 0.016, fx); settle(view.terrain); b.command('blue', { type: 'delegate', on: true });
  b.command('blue', { type: 'begin' });
  const times = [];
  for (let i = 0; i < 1500 && b.phase !== 'over'; i++) {
    b.step(); fx.consume(b.drainEvents(), b); fx.update(0.1);
    if (i % 3 === 0) {
      const s = [5.6, 1.5, 12, 3][(i / 300) | 0] || 8, t = performance.now();
      view.draw(c, { ox: 720 - 128 * s, oy: 450 - 96 * s, scale: s }, v, 0.05, fx); times.push(performance.now() - t);
      assert.equal(c.stack.length, 0);
    }
  }
  times.sort((p, q) => p - q); assert.ok(times[times.length >> 1] < 8, `median frame ${times[times.length >> 1].toFixed(1)} ms`);
  const end = b.recorder.duration; assert.ok(end > 20);
  for (let t = 0; t < end; t += end / 25)
    view.drawReplay(c, { ox: 0, oy: 0, scale: 5 }, real.sampleReplay(b.recorder, t), { enemies: true });
  view.dispose();
});
