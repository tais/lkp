// What other browsers do otherwise. The game was made in Firefox; these are the things that went wrong, or could go wrong, in Safari and Chrome.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { game, frames, key, start, enter, win, errors } from './game.harness.js';
import { RegionView } from '../src/render/regionView.js';
import { ring } from '../src/render/pencil.js';
import { GameAudio } from '../src/audio/audio.js';
import { Input } from '../src/ui/input.js';

const root = new URL('../', import.meta.url), read = f => readFileSync(new URL(f, root), 'utf8');
const sources = readdirSync(new URL('src/', root), { recursive: true }).filter(f => f.endsWith('.js')).map(f => [f, read('src/' + f)]);

// Every context of the harness is watched: how long is the path, is it one single arc, and are there dashes on the pen?
const P = Object.getPrototypeOf(document.createElement('canvas').getContext('2d')), seen = { lone: 0, carried: 0, dashed: 0, on: false };
for (const k of ['moveTo', 'lineTo', 'arc', 'ellipse', 'rect', 'roundRect', 'quadraticCurveTo', 'bezierCurveTo', 'arcTo', 'closePath']) { const f = P[k]; P[k] = function (...a) { this.long = (this.long || 0) + 1; this.only = this.long === 1 && k === 'arc'; return f.apply(this, a); }; }
{ const f = P.beginPath; P.beginPath = function () { this.long = 0; this.only = false; return f.call(this); }; }
P.setLineDash = function (d) { this.dash = d.length > 0; };
{ const f = P.save, g = P.restore; P.save = function () { (this.pens ||= []).push(this.dash); return f.call(this); }; P.restore = function () { if (this.pens && this.pens.length) this.dash = this.pens.pop(); this.carry(); return g.call(this); }; }
P.carry = function () { if (seen.on) seen.carried += this.long || 0; };
for (const k of ['translate', 'rotate', 'scale']) { const f = P[k]; P[k] = function (...a) { this.carry(); return f.apply(this, a); }; }
{ const f = P.stroke; P.stroke = function (...a) { if (this.dash && !a.length) { seen.dashed++; if (this.only) seen.lone++; } return f.apply(this, a); }; }

test('a dashed circle does not begin with its arc, or Safari draws it as a whole line', () => {
  const calls = []; ring({ moveTo: (...a) => calls.push(['moveTo', ...a]), arc: (...a) => calls.push(['arc', ...a]) }, 10, 20, 5);
  assert.deepEqual(calls, [['moveTo', 15, 20], ['arc', 10, 20, 5, 0, Math.PI * 2]]);
  for (const [f, text] of sources) for (const part of text.split(/setLineDash\((?!\[\]\))/).slice(1)) { // from a dashed pen until it is a plain one again
    const till = part.search(/setLineDash\(\[\]\)|\.restore\(\)|\n {2}\}/), run = part.slice(0, till < 0 ? 900 : till);
    assert.ok(!/beginPath\(\);\s*\w+\.arc\(/.test(run), `${f}: ${run.slice(0, 160)}`);
  }
});

test('in a battle no dashed line is one single arc', () => {
  const f = start(); enter(f); game.actionsRef.begin(); f.battle.command('blue', { type: 'support', kind: 'artillery', x: 120, y: 80 }); f.battle.command('blue', { type: 'support', kind: 'recon', x: 120, y: 80 });
  seen.lone = seen.dashed = 0; frames(60); assert.ok(seen.dashed > 60, `${seen.dashed} dashed lines were drawn`); assert.equal(seen.lone, 0); assert.deepEqual(errors, []);
});

// Safari moves the path that lies on the paper along with every turn of the paper. All the roads or all the woods of a town, a thousand houses long, took it more
// than a second, in slices of a tenth: the map stood still after a click on a town.
test('the houses of the countryside are not drawn with a long path still on the paper', () => {
  const view = new RegionView(); let worst = 0;
  for (const t of game.world.territories.slice(0, 6)) { const s = view.site(game.world, t, null); seen.on = true; seen.carried = 0; while (s.steps && !s.ready) if (s.steps.next().done) { s.ready = true; s.steps = null; } seen.on = false; worst = Math.max(worst, seen.carried); }
  assert.ok(worst < 1e6, `${worst} points were carried along`);
});

test('an arrow key that is let go while Cmd is down does not keep the map moving', () => {
  key('ArrowLeft'); assert.equal(game.input.arrows.size, 0);
  win.dispatch('keydown', { code: 'ArrowLeft', key: 'ArrowLeft' }); assert.equal(game.input.arrows.size, 1); win.dispatch('keydown', { code: 'MetaLeft', key: 'Meta', metaKey: true });
  win.dispatch('keyup', { code: 'MetaLeft', key: 'Meta' }); assert.equal(game.input.arrows.size, 0); // a Mac never tells that the arrow came up
  assert.ok(Input.prototype.gesture, 'Safari has pinch events of its own');
});

test('sound that was stopped from outside comes back with the next click or key', () => {
  let asked = 0; const audio = game.audio; audio.failed = false; audio.ctx = { state: 'interrupted', resume: () => { asked++; return Promise.resolve(); } };
  key('KeyO', 'o'); assert.equal(asked, 1); key('KeyO', 'o'); assert.equal(asked, 2, 'not only the first time'); audio.ctx.state = 'suspended'; key('KeyO', 'o'); assert.equal(asked, 3);
  audio.ctx.state = 'running'; key('KeyO', 'o'); assert.equal(asked, 3); audio.ctx = null; audio.failed = true; assert.equal(new GameAudio({ Context: null }).unlock(), undefined);
});

test('looks the same in every browser: one font for numbers, and no frame round a whole panel', () => {
  const css = read('style.css'); for (const [f, text] of [...sources, ['style.css', css]]) assert.ok(!/ui-monospace/.test(text), `${f}: only Safari has that font, and its arrow for Shift is a smudge at this size`);
  assert.match(css, /section\[tabindex="-1"\]:focus-visible \{ outline: none; \}/); for (const f of ['src/ui/forces.js', 'src/ui/debrief.js']) assert.match(read(f), /h\('section\.panel[^']*', \{[^}]*tabindex: '-1'/);
});

// Safari 16, Chrome 105 and Firefox 121 have to be enough, and index.html says so to whoever has less. Newer things go in this list, or get a way round.
test('nothing is used that those browsers do not have', () => {
  const js = /\.(filter = ['`]|toSorted|toReversed|toSpliced|isPointInStroke|withResolvers)\b|Object\.groupBy|Map\.groupBy|Array\.fromAsync|structuredClone|requestIdleCallback|createConicGradient|\bctx\.reset\(\)|new Set\([^)]*\)\.(union|intersection|difference)|\(\?<[=!]|URL\.parse|\.at\(-?\d+\)\s*=[^=]/;
  for (const [f, text] of sources) assert.ok(!js.test(text), `${f}: ${(js.exec(text) || [])[0]}`);
  for (const [f, text] of sources) for (const m of text.matchAll(/letterSpacing = /g)) assert.match(text.slice(Math.max(0, m.index - 40), m.index), /'letterSpacing' in ctx\) \w+\.$/, `${f}: older Safari has no letterSpacing`);
  const css = read('style.css').replace(/@supports[^{]*\{[^}]*\}\s*\}/g, ''); assert.ok(!/color-mix|backdrop-filter|@container|@layer|@property|light-dark\(|oklch|\d(dvh|svh|lvh)|round\(/.test(css), 'newer css'); assert.match(css, /-webkit-user-select: none/); assert.match(css, /-webkit-mask/);
  const html = read('index.html'); assert.match(html, /Safari 16, Chrome or Edge 105, Firefox 121/); assert.match(read('README.md'), /Safari 16, Chrome or Edge 105, Firefox 121/);
});

// What an old browser gets to see. The script in index.html is run here with little more than it needs.
test('an old browser, and a page that did not load, say so', () => {
  const code = /<script>([\s\S]*?)<\/script>/.exec(read('index.html'))[1]; assert.ok(!/=>|\bconst\b|\blet\b|`/.test(code), 'an old browser has to be able to read this one');
  const run = ({ able, loaded, has = true }) => { const p = { hidden: true, textContent: '' }, w = loaded ? { game: {} } : {}, on = {}, C = function () {}; if (able) C.prototype.roundRect = () => {};
    new Function('window', 'document', 'addEventListener', 'CanvasRenderingContext2D', 'CSS', code)(w, { getElementById: () => p }, (t, fn) => { on[t] = fn; }, C, { supports: () => has }); if (on.load) on.load(); return p.hidden ? '' : p.textContent; };
  assert.equal(run({ able: true, loaded: true }), ''); assert.match(run({ able: true, loaded: false }), /did not load/); assert.match(run({ able: false, loaded: true }), /too old/); assert.match(run({ able: false, loaded: false }), /too old/); assert.match(run({ able: true, loaded: true, has: false }), /too old/);
});
