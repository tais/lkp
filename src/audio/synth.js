// Renders every sound in the game into plain sample arrays. No WebAudio here, so it can be tested in Node.
//
// A gunshot is built from what you really hear: the sharp crack, the muzzle blast (noise that gets darker as it
// fades), a low thump, the working parts of the weapon, and the echo that comes back from the surroundings.
import { RNG, hashSeed } from '../core/rng.js';
import { TAU, clamp, lerp } from '../core/math.js';

const coef = (hz, sr) => 1 - Math.exp((-TAU * hz) / sr); // one-pole low-pass
const GUN = { len: 0.5, crack: 0.5, body: 0.05, cut: 5000, bodyGain: 1, hz: 130, thump: 0.5, thumpDecay: 0.05, tail: 0.12, tailDecay: 0.12, tailCut: 1200, mech: 0, mechAt: 0.03, echo: [], drive: 1.6 };

const GUNS = {
  carbine: { crack: 0.75, body: 0.038, cut: 6800, hz: 165, thump: 0.4, thumpDecay: 0.035, tail: 0.13, tailDecay: 0.11, mech: 0.10 },
  rifle: { crack: 0.6, body: 0.058, cut: 4200, hz: 118, thump: 0.65, thumpDecay: 0.05, tail: 0.16, tailDecay: 0.14, mech: 0.16, mechAt: 0.045 },
  smg: { len: 0.2, crack: 0.05, body: 0.022, cut: 1700, hz: 210, thump: 0.25, thumpDecay: 0.02, tail: 0.03, tailDecay: 0.05, mech: 0.34, mechAt: 0.02, drive: 1 },
  shotgun: { len: 0.8, crack: 0.45, body: 0.10, cut: 3400, hz: 78, thump: 0.95, thumpDecay: 0.10, tail: 0.24, tailDecay: 0.22, tailCut: 900 },
  lmg: { len: 0.4, crack: 0.7, body: 0.042, cut: 5600, hz: 140, thump: 0.5, thumpDecay: 0.04, tail: 0.11, tailDecay: 0.10, mech: 0.14, mechAt: 0.03 },
  gpmg: { len: 0.5, crack: 0.62, body: 0.06, cut: 3700, hz: 98, thump: 0.8, thumpDecay: 0.06, tail: 0.15, tailDecay: 0.14, tailCut: 900, mech: 0.13, mechAt: 0.035 },
  hmg: { len: 0.9, crack: 0.55, body: 0.09, cut: 2500, hz: 62, thump: 1.15, thumpDecay: 0.10, tail: 0.24, tailDecay: 0.26, tailCut: 650, mech: 0.10, mechAt: 0.05, drive: 2.1 },
  dmr: { len: 1.1, crack: 0.95, body: 0.06, cut: 5000, hz: 105, thump: 0.65, thumpDecay: 0.06, tail: 0.17, tailDecay: 0.32, tailCut: 1000, echo: [[0.19, 0.16], [0.36, 0.08]] },
  sniper: { len: 2.3, crack: 1.25, body: 0.085, cut: 4600, hz: 72, thump: 0.95, thumpDecay: 0.11, tail: 0.24, tailDecay: 0.62, tailCut: 780, echo: [[0.27, 0.24], [0.52, 0.15], [0.93, 0.08]], drive: 2 },
  autocannon: { len: 1, crack: 0.5, body: 0.10, cut: 2700, hz: 70, thump: 1.1, thumpDecay: 0.10, tail: 0.25, tailDecay: 0.28, tailCut: 700, mech: 0.22, mechAt: 0.07, drive: 2 },
  aagun: { len: 0.8, crack: 0.85, body: 0.062, cut: 3900, hz: 84, thump: 0.95, thumpDecay: 0.075, tail: 0.2, tailDecay: 0.2, tailCut: 900, mech: 0.12, mechAt: 0.03, drive: 2 }, // lighter and sharper than the autocannon, and much faster
  heli_cannon: { len: 0.85, crack: 0.45, body: 0.085, cut: 2300, hz: 76, thump: 1.05, thumpDecay: 0.09, tail: 0.3, tailDecay: 0.26, tailCut: 800, drive: 1.9 },                 // from above: more air than bang
  tankgun: { len: 2.9, crack: 1.6, body: 0.13, cut: 3600, bodyGain: 1.7, hz: 43, thump: 0.75, thumpDecay: 0.2, tail: 0.4, tailDecay: 0.8, tailCut: 520, echo: [[0.42, 0.3], [0.85, 0.16]], drive: 1.3 },
};

// Same peak for every sound, and silence at both ends: a tenth of a millisecond in, twelve milliseconds out, so nothing clicks.
function finish(out, sr, peak = 0.95) {
  const fade = Math.min(out.length, Math.floor(sr * 0.012)), rise = Math.ceil(sr * 0.0001); let max = 1e-6;
  for (let i = 0; i < out.length; i++) { out[i] *= Math.min(1, i / rise, (out.length - 1 - i) / fade); max = Math.max(max, Math.abs(out[i])); }
  for (let i = 0; i < out.length; i++) out[i] *= peak / max;
  return out;
}
function addEcho(out, sr, taps) {
  const dry = out.slice();
  for (const [delay, gain] of taps) { const d = Math.floor(delay * sr), k = coef(1400, sr); let y = 0; for (let i = d; i < out.length; i++) { y += k * (dry[i - d] - y); out[i] += y * gain; } }
}
function gun(sr, rng, params) {
  const o = { ...GUN, ...params }, out = new Float32Array(Math.ceil(o.len * sr)), kt = coef(o.tailCut, sr);
  let b1 = 0, b2 = 0, t1 = 0, t2 = 0, phase = 0, m = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, w = rng.next() * 2 - 1;
    let v = o.crack * (w * 0.7 * Math.exp(-t / 0.0011) + (t < 0.0016 ? 1 - t / 0.0008 : 0));
    const cut = o.cut * (0.14 + 0.86 * Math.exp(-t / (o.body * 0.55))), kb = coef(cut, sr);
    b1 += kb * (w - b1); b2 += kb * (b1 - b2); v += b2 * Math.sqrt(sr / cut) * 0.55 * o.bodyGain * Math.exp(-t / o.body);
    phase += (TAU * o.hz * (0.6 + 0.9 * Math.exp(-t / 0.018))) / sr; v += Math.sin(phase) * o.thump * Math.exp(-t / o.thumpDecay) * Math.min(1, t / 0.001);
    t1 += kt * (w - t1); t2 += kt * (t1 - t2); v += t2 * Math.sqrt(sr / o.tailCut) * o.tail * (1 - Math.exp(-t / 0.02)) * Math.exp(-t / o.tailDecay);
    if (o.mech && t > o.mechAt) { const q = t - o.mechAt; m = (Math.sin(TAU * 2350 * q) + Math.sin(TAU * 3710 * q) * 0.6 + w * 0.7) * Math.exp(-q / 0.006); v += m * o.mech; }
    out[i] = Math.tanh(v * o.drive);
  }
  if (o.echo.length) addEcho(out, sr, o.echo);
  return finish(out, sr);
}

const BLASTS = {
  boomSmall: { len: 1.3, crack: 1.6, body: 0.09, cut: 4800, bodyGain: 1.7, hz: 78, thump: 0.6, thumpDecay: 0.14, rumble: 0.25, rumbleDecay: 0.3, debris: 26, spread: 0.7 },
  boom: { len: 2.3, crack: 1.5, body: 0.17, cut: 3600, bodyGain: 1.7, hz: 56, thump: 0.7, thumpDecay: 0.24, rumble: 0.45, rumbleDecay: 0.55, debris: 60, spread: 1.3 },
  boomBig: { len: 3.6, crack: 1.4, body: 0.34, cut: 2600, bodyGain: 1.8, hz: 40, thump: 0.8, thumpDecay: 0.42, rumble: 0.75, rumbleDecay: 1.0, debris: 110, spread: 2.2 },
  boomMetal: { len: 3, crack: 1.5, body: 0.22, cut: 3400, bodyGain: 1.7, hz: 50, thump: 0.75, thumpDecay: 0.3, rumble: 0.5, rumbleDecay: 0.7, debris: 70, spread: 1.7, metal: 0.4 },
};
function blast(sr, rng, o) {
  const out = new Float32Array(Math.ceil(o.len * sr)), kr = coef(95, sr); let b1 = 0, b2 = 0, r1 = 0, r2 = 0, phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, w = rng.next() * 2 - 1, cut = o.cut * (0.08 + 0.92 * Math.exp(-t / (o.body * 0.7))), kb = coef(cut, sr);
    let v = o.crack * w * Math.exp(-t / 0.003);
    b1 += kb * (w - b1); b2 += kb * (b1 - b2); v += b2 * Math.sqrt(sr / cut) * 0.7 * (o.bodyGain || 1) * Math.exp(-t / o.body);
    phase += (TAU * o.hz * (0.55 + 1.1 * Math.exp(-t / 0.05))) / sr; v += Math.sin(phase) * o.thump * Math.exp(-t / o.thumpDecay) * Math.min(1, t / 0.002);
    r1 += kr * (w - r1); r2 += kr * (r1 - r2); v += r2 * 9 * o.rumble * (1 - Math.exp(-t / 0.05)) * Math.exp(-t / o.rumbleDecay);
    if (o.metal) v += (Math.sin(TAU * 311 * t) + Math.sin(TAU * 487 * t) + Math.sin(TAU * 733 * t) * 0.7) * o.metal * 0.25 * Math.exp(-t / 0.35);
    out[i] = Math.tanh(v * 1.2);
  }
  // Earth, glass and stone coming down: short dull ticks, thinning out.
  for (let g = 0; g < o.debris; g++) {
    const at = 0.1 + Math.pow(rng.next(), 1.4) * o.spread, start = Math.floor(at * sr), dur = rng.range(0.004, 0.022), cut = rng.range(500, 3800), k = coef(cut, sr), gain = rng.range(0.05, 0.24) * Math.exp(-at / (o.spread * 0.75)); let y = 0;
    for (let i = 0, n = Math.floor(dur * 5 * sr); i < n && start + i < out.length; i++) { y += k * (rng.next() * 2 - 1 - y); out[start + i] += y * Math.sqrt(sr / cut) * 0.5 * gain * Math.exp(-i / sr / dur); }
  }
  return finish(out, sr);
}
// Noise through a band that moves: rockets, squelch, wind gusts.
function sweep(sr, rng, { len, from, to, q = 1.2, attack = 0.01, decay = 0.2, pop = 0, popHz = 90, hold = 0 }) {
  const out = new Float32Array(Math.ceil(len * sr)); let lo = 0, band = 0, phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, x = t / len, f = 2 * Math.sin((Math.PI * Math.min(from * Math.pow(to / from, x), sr / 7)) / sr), w = rng.next() * 2 - 1;
    lo += f * band; band += f * (w - lo - band / q);
    phase += (TAU * popHz * (0.6 + Math.exp(-t / 0.02))) / sr;
    out[i] = band * Math.min(1, t / attack) * Math.exp(-Math.max(0, t - hold) / decay) + (pop ? pop * (Math.sin(phase) + w * 0.4 * Math.exp(-t / 0.006)) * Math.exp(-t / 0.05) : 0);
  }
  return finish(out, sr);
}
function tones(sr, len, parts, noise = 0, rng = null) {
  const out = new Float32Array(Math.ceil(len * sr));
  for (let i = 0; i < out.length; i++) {
    const t = i / sr; let v = 0;
    for (const [at, hz, gain, decay] of parts) if (t >= at) v += Math.sin(TAU * hz * (t - at)) * gain * Math.exp(-(t - at) / decay) * Math.min(1, (t - at) / 0.0008);
    if (noise) v += (rng.next() * 2 - 1) * noise * Math.exp(-t / 0.002);
    out[i] = v;
  }
  return finish(out, sr);
}
// A radio set keying up: a click, a slice of static, a click. [start, length, loudness] per burst.
function squelch(sr, rng, bursts, centre) {
  const end = bursts.reduce((m, b) => Math.max(m, b[0] + b[1]), 0) + 0.05, out = new Float32Array(Math.ceil(end * sr)), f = 2 * Math.sin((Math.PI * centre) / sr); let lo = 0, band = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, w = rng.next() * 2 - 1; lo += f * band; band += f * (w - lo - band / 1.6); let v = 0;
    for (const [at, len, gain] of bursts) {
      if (t >= at && t < at + len) v += band * gain * Math.min(1, (t - at) / 0.003, (at + len - t) / 0.004);
      for (const c of [at, at + len]) if (t >= c && t < c + 0.012) v += Math.sin(TAU * 1150 * (t - c)) * 0.9 * gain * Math.exp(-(t - c) / 0.002);
    }
    out[i] = v;
  }
  return finish(out, sr, 0.8);
}

// Short hard or dull ticks scattered over a moment: falling stone, glass, a rattling sling. The first one comes at once.
function grains(sr, rng, { len, n, spread, dur, cut, gain = [0.3, 1], ping = 0, skew = 1.6 }) {
  const out = new Float32Array(Math.ceil(len * sr));
  for (let g = 0; g < n; g++) {
    const start = Math.floor((g ? Math.pow(rng.next(), skew) * spread : 0) * sr), d = rng.range(...dur), hz = rng.range(...cut), k = coef(hz, sr), v = rng.range(...gain) * Math.exp(-start / sr / spread); let x = 0, y = 0, z = 0;
    for (let i = 0, m = Math.floor(d * 6 * sr); i < m && start + i < out.length; i++) {
      const t = i / sr, e = Math.exp(-t / d) * Math.min(1, t / 0.0004); x += k * (rng.next() * 2 - 1 - x); y += k * (x - y); z += k * 0.25 * (y - z);
      out[start + i] += ((y - z) * Math.sqrt(sr / hz) * 0.9 * (1 - ping) + (Math.sin(TAU * hz * t) + 0.55 * Math.sin(TAU * hz * 2.76 * t)) * ping * 0.5) * v * e;
    }
  }
  return out;
}
const add = (out, more, gain = 1, at = 0) => { for (let i = 0; i < more.length && i + at < out.length; i++) out[i + at] += more[i] * gain; return out; };
// Something soft and heavy meeting the ground: a boot, a body.
function drop(sr, rng, { len, hz, thump, decay, noise, cut, scuff = 0, scuffAt = 0.05, scuffCut = 2600, scuffLen = 0.03, attack = 0.002 }) {
  const out = new Float32Array(Math.ceil(len * sr)), k = coef(cut, sr), ks = coef(scuffCut, sr), kl = coef(scuffCut * 0.3, sr); let a = 0, b = 0, c = 0, d = 0, e = 0, phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, w = rng.next() * 2 - 1, q = (t - scuffAt) / scuffLen; phase += (TAU * hz * (0.75 + 0.6 * Math.exp(-t / 0.012))) / sr;
    a += k * (w - a); b += k * (a - b); c += ks * (w - c); d += ks * (c - d); e += kl * (d - e);
    out[i] = (Math.sin(phase) * thump * Math.exp(-t / decay) + b * Math.sqrt(sr / cut) * noise * Math.exp(-t / (decay * 0.7))) * Math.min(1, t / attack) + (d - e) * Math.sqrt(sr / scuffCut) * 1.6 * scuff * Math.exp(-q * q);
  }
  return out;
}
// A bullet that passes close by: the shock wave it drags along, and nothing of the gun. The worst of it is over in a few milliseconds.
function snap(sr, rng) {
  const out = new Float32Array(Math.ceil(0.2 * sr)), k = coef(1700, sr), kh = coef(5200, sr), back = rng.range(0.011, 0.024), wide = rng.range(0.00022, 0.00034); let l = 0, m = 0, h = 0, hiss = 0;
  const wave = t => (t < 0 || t > wide * 2 ? 0 : 1 - t / wide);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, w = rng.next() * 2 - 1; l += k * (w - l); m += k * (l - m); h += kh * (w - l * 1.4 - h); hiss += kh * (h - hiss);
    out[i] = Math.tanh(wave(t) * 1.8 + hiss * (2.4 * Math.exp(-t / 0.0018) + 1 * Math.exp(-t / 0.014)) - wave(t - back) * 0.5 + m * 1.6 * Math.exp(-t / 0.03) + (t > back ? hiss * 0.85 * Math.exp(-(t - back) / 0.016) : 0));
  }
  return finish(out, sr);
}
// A shell on its way down: a falling tone with air in it, louder and louder. It breaks off just before the ground.
function whistle(sr, rng, { len, from, to, rise }) {
  const out = new Float32Array(Math.ceil(len * sr)); let phase = 0, lo = 0, band = 0, drift = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, x = t / len, w = rng.next() * 2 - 1; drift += 0.0006 * (w - drift * 0.4);
    const hz = from * Math.pow(to / from, x * x * 0.55 + x * 0.45) * (1 + 0.05 * drift), f = 2 * Math.sin((Math.PI * hz) / sr);
    lo += f * band; band += f * (w - lo - band * 0.07); phase += (TAU * hz) / sr;
    out[i] = (Math.sin(phase) * (0.62 + 0.14 * Math.sin(TAU * 27 * t)) + Math.sin(phase * 2) * 0.07 + band * 0.42) * Math.pow(10, ((x - 1) * rise) / 20) * Math.min(1, t / 0.08);
  }
  return finish(out, sr);
}
// A jet that comes in low and goes over: first a hiss far off, then the roar, and its pitch sinks as it passes.
export const JET_OVER = 4.4; // seconds into the sound at which it is right above
function jet(sr, rng) {
  const out = new Float32Array(Math.ceil(7.4 * sr)), k1 = coef(150, sr); let lo = 0, band = 0, a = 0, b = 0, c = 0, phase = 0, crackle = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, u = (t - JET_OVER) / 0.55, side = u / Math.sqrt(1 + u * u), near = 1 / Math.sqrt(1 + u * u), w = rng.next() * 2 - 1;
    const loud = near * 0.85 + 0.15 * Math.exp(-Math.max(0, u) / 4) * clamp(1 + u / 7, 0, 1), hz = 1250 * (1 - 0.42 * side), f = 2 * Math.sin((Math.PI * hz) / sr), kb = coef(500 + 5200 * near * near, sr);
    lo += f * band; band += f * (w - lo - band * 0.55); a += kb * (w - a); b += k1 * (w - b); c += k1 * (b - c); phase += (TAU * hz * 2.1) / sr;
    if (rng.next() < 0.0012) crackle = rng.range(0.4, 1); crackle *= 0.986; // the tearing sound of an engine at full power
    out[i] = Math.tanh((band * 0.5 + a * (0.5 + crackle * 0.9 * (u > -0.6 ? 1 : 0)) + c * 4 + Math.sin(phase) * 0.05 * (1 - near)) * loud * 1.5) * Math.min(1, t / 0.5) * clamp((7.4 - t) / 1.4, 0, 1);
  }
  return finish(out, sr);
}
// Guns somewhere beyond the horizon: only what the ground and the air let through, rolling back from the hills.
function farGuns(sr, rng) {
  const len = 4.6, out = new Float32Array(Math.ceil(len * sr)), n = rng.int(2, 5); let at = 0.05;
  for (let g = 0; g < n && at < len - 1.6; g++, at += rng.range(0.16, 0.75)) {
    const lp = coef(rng.range(260, 400), sr), hp = coef(110, sr), v = rng.range(0.35, 1), decay = rng.range(0.22, 0.5), roll = rng.range(0.25, 0.6), start = Math.floor(at * sr); let a = 0, b = 0, c = 0;
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / sr, w = rng.next() * 2 - 1; a += lp * (w - a); b += lp * (a - b); c += hp * (b - c);
      out[i] += (b - c * 0.8) * v * (Math.exp(-t / decay) * Math.min(1, t / 0.03) + 0.35 * Math.min(1, t / roll) * Math.exp(-t / 0.8));
    }
  }
  for (let i = 0; i < out.length; i++) out[i] *= clamp((len - i / sr) / 0.8, 0, 1);
  return finish(out, sr);
}
// Our own battery opening fire, on the map of the campaign: three guns one after the other, a few hundred metres off.
function battery(sr, rng) {
  const len = 1.5, out = new Float32Array(Math.ceil(len * sr)), lp = coef(620, sr);
  for (const [at, v] of [[0, 1], [0.2, 0.85], [0.47, 0.95]]) {
    const start = Math.floor(at * sr); let a = 0, b = 0, phase = 0;
    for (let i = start; i < out.length; i++) { const t = (i - start) / sr; a += lp * (rng.next() * 2 - 1 - a); b += lp * (a - b); phase += (TAU * (52 + 60 * Math.exp(-t / 0.03))) / sr; out[i] += v * Math.min(1, t / 0.004) * (b * 2.6 * Math.exp(-t / 0.16) + Math.sin(phase) * 0.5 * Math.exp(-t / 0.13)); }
  }
  for (let i = 0; i < out.length; i++) out[i] *= clamp((len - i / sr) / 0.4, 0, 1);
  return finish(out, sr);
}
// Low brass and one stroke on a drum, for the end of a battle. notes: [start, hertz, loudness].
function brass(sr, rng, len, notes) {
  const N = 2048, dark = new Float32Array(N + 1), bright = new Float32Array(N + 1), out = new Float32Array(Math.ceil(len * sr));
  for (let i = 0; i <= N; i++) for (let h = 1; h <= 12; h++) { const s = Math.sin((TAU * h * i) / N); dark[i] += s * Math.pow(h, -2.3); bright[i] += s * Math.pow(h, -1.25); }
  const read = (table, p) => { const x = (p - Math.floor(p)) * N, i = Math.floor(x); return table[i] + (table[i + 1] - table[i]) * (x - i); };
  for (const [at, hz, gain] of notes) for (const off of [0.9978, 1.0024]) {
    let p = rng.next();
    for (let i = Math.floor(at * sr); i < out.length; i++) {
      const t = i / sr - at, blow = Math.min(1, t / 0.055) * Math.exp(-Math.max(0, t - 0.12) / 0.85), open = blow * (0.35 + 0.4 * Math.exp(-t / 0.16)); p += (hz * off * (1 - 0.02 * Math.exp(-t / 0.02))) / sr;
      out[i] += (read(dark, p) * (1 - open) + read(bright, p) * open) * blow * gain * 0.3;
    }
  }
  add(out, drop(sr, rng, { len: 0.7, hz: 62, thump: 0.9, decay: 0.16, noise: 0.35, cut: 700 }), 0.8);
  for (let i = 0; i < out.length; i++) out[i] *= clamp((len - i / sr) / 0.45, 0, 1);
  return finish(out, sr);
}

// Seamless loops: the end is blended into the start.
function loop(sr, seconds, fn, peak = 0.9) {
  const n = Math.floor(seconds * sr), x = Math.floor(Math.min(0.5, seconds / 4) * sr), raw = new Float32Array(n + x), out = new Float32Array(n);
  for (let i = 0; i < n + x; i++) raw[i] = fn(i / sr);
  // Equal power, because the two ends are unrelated noise and a straight blend would dip in the middle.
  for (let i = 0; i < n; i++) { const a = i < x ? i / x : 1; out[i] = raw[i] * Math.sqrt(a) + (i < x ? raw[n + i] * Math.sqrt(1 - a) : 0); }
  let max = 1e-6; for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(out[i])); for (let i = 0; i < n; i++) out[i] *= peak / max;
  return out;
}
// The strokes of the engine repeat exactly, so they are read from a table of one turn; only the noise is blended at the seam.
// lorry: a slow, knocking diesel with a load that rattles in the back.
function engine(sr, rng, tracked, lorry = false) {
  const base = tracked ? 31 : lorry ? 24 : 38, secs = 3, N = 1024, turn = new Float32Array(N + 1), puff = Float32Array.from(turn, (_, i) => 0.8 + Math.pow(0.5 + 0.5 * Math.sin((TAU * i) / N), 3) * 3.4), k = coef(tracked ? 700 : lorry ? 1500 : 1100, sr), box = [0.9, 0.2, 0.55, 0, 0.7, 0.3, 0.1], uneven = Array.from({ length: base * secs }, () => rng.range(0.86, 1.1)); let n1 = 0, n2 = 0;
  for (let h = 1; h <= 22; h++) { const g = Math.pow(h, -0.85) * rng.range(0.6, 1.2), ph = rng.range(0, TAU); for (let i = 0; i <= N; i++) turn[i] += Math.sin((TAU * h * i) / N + ph) * g; }
  const out = loop(sr, secs, () => { n1 += k * (rng.next() * 2 - 1 - n1); n2 += k * (n1 - n2); return n2; }, 1); let max = 1e-6;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, c = t * base, stroke = Math.floor(c), u = c - stroke, x = u * N, n = Math.floor(x), now = uneven[stroke % uneven.length], next = uneven[(stroke + 1) % uneven.length];
    let v = (turn[n] + (turn[n + 1] - turn[n]) * (x - n)) * 0.34 * lerp(now, next, u) + out[i] * puff[n];
    if (tracked) { const q = (t * 11) % 1; v += Math.sin((TAU * 620 * q) / 11) * Math.exp(-q * 16) * 0.55 + (rng.next() * 2 - 1) * Math.exp(-q * 28) * 0.5; } // track links
    if (lorry) { v += Math.sin(TAU * 1180 * u / base) * Math.exp(-u * 9) * 0.5 * now; const q = (t * 7) % 1, b = box[Math.floor(t * 7) % 7]; v += (Math.sin(TAU * 410 * q / 7) * 0.5 + (rng.next() * 2 - 1) * 0.6) * Math.exp(-q * 13) * b * 0.55 * Math.min(1, q * 60); } // the knock of every stroke, and boxes that jump
    out[i] = Math.tanh(v * 0.8); max = Math.max(max, Math.abs(out[i]));
  }
  for (let i = 0; i < out.length; i++) out[i] *= 0.9 / max;
  return out;
}
// Every battery within reach at the same moment: the horizon rolls. One gun after the other at first, then they run into each other.
function barrage(sr, rng) {
  const len = 5.6, out = new Float32Array(Math.ceil(len * sr)); let at = 0.03;
  for (let g = 0; g < 26 && at < len - 1.7; g++, at += rng.range(0.05, 0.3) * (g < 4 ? 1.3 : 0.75)) {
    const lp = coef(rng.range(330, 560), sr), hp = coef(85, sr), v = rng.range(0.4, 1) * (g % 6 === 0 ? 1.25 : 1), decay = rng.range(0.16, 0.36), roll = rng.range(0.2, 0.5), start = Math.floor(at * sr), n = Math.floor(1.9 * sr); let a = 0, b = 0, c = 0, ph = 0;
    for (let i = 0; i < n && start + i < out.length; i++) {
      const t = i / sr, w = rng.next() * 2 - 1; a += lp * (w - a); b += lp * (a - b); c += hp * (b - c); ph += (TAU * (46 + 58 * Math.exp(-t / 0.035))) / sr;
      out[start + i] += ((b - c * 0.7) * 2.2 * (Math.exp(-t / decay) * Math.min(1, t / 0.012) + 0.3 * Math.min(1, t / roll) * Math.exp(-t / 0.55)) + Math.sin(ph) * 0.3 * Math.exp(-t / 0.11) * Math.min(1, t / 0.004)) * v * clamp((n - i) / sr / 0.3, 0, 1);
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * 0.8) * clamp((len - i / sr) / 1.1, 0, 1);
  return finish(out, sr);
}
// A box of ammunition set down, its lid, and a belt that is drawn out of it.
function fill(sr, rng) {
  const out = new Float32Array(Math.ceil(0.95 * sr)); add(out, drop(sr, rng, { len: 0.3, hz: rng.range(120, 165), thump: 0.7, decay: 0.035, noise: 1, cut: rng.range(900, 1400), scuff: 0.3, scuffAt: 0.08, scuffLen: 0.03, attack: 0.001 }), 1);
  add(out, grains(sr, rng, { len: 0.12, n: 3, spread: 0.02, dur: [0.004, 0.012], cut: [900, 1900], ping: 0.6 }), 0.5, Math.floor(rng.range(0.2, 0.27) * sr)); const from = rng.range(0.34, 0.42), n = rng.int(7, 11);
  for (let i = 0; i < n; i++) add(out, grains(sr, rng, { len: 0.05, n: 2, spread: 0.006, dur: [0.0015, 0.005], cut: [2200, 4300], ping: 0.45 }), 0.3 + 0.12 * Math.sin(i * 1.7), Math.floor((from + i * 0.041 + rng.range(0, 0.012)) * sr));
  return finish(out, sr);
}
// Cartridges that go off in a fire: dry, uneven pops, now and then one of the big ones.
function cookoff(sr, rng) {
  const len = 2.4, out = new Float32Array(Math.ceil(len * sr)); let at = 0; const pop = [0, 1, 2].map(k => gun(sr, rng, { len: 0.22 + k * 0.1, crack: 0.5, body: 0.014 + k * 0.012, cut: 4200 - k * 1100, hz: 210 - k * 60, thump: 0.35 + k * 0.3, thumpDecay: 0.018 + k * 0.03, tail: 0.05, tailDecay: 0.05, drive: 1.3 }));
  for (let i = 0; i < 22 && at < len - 0.45; i++, at += rng.chance(0.35) ? rng.range(0.16, 0.34) : rng.range(0.03, 0.11)) { const big = i === 0 || rng.chance(0.16) ? 2 : rng.int(0, 1); add(out, pop[big], rng.range(0.35, 0.8) * (big === 2 ? 1.25 : 1), Math.floor(at * sr)); }
  return finish(out, sr);
}
// A burst from the guns of an air defence vehicle, all of it in one sample: both pairs of barrels, a hair apart, tearing at the air.
function flak(sr, rng) {
  const out = new Float32Array(Math.ceil(1.75 * sr)), kinds = [0, 1, 2].map(() => gun(sr, rng, { ...GUNS.aagun, len: 0.55, cut: 3900 * rng.range(0.9, 1.1), hz: 84 * rng.range(0.94, 1.06) })); let at = 0;
  for (let i = 0; i < 14; i++, at += rng.range(0.066, 0.076)) { add(out, kinds[i % 3], i ? rng.range(0.72, 0.95) : 1, Math.floor(at * sr)); add(out, kinds[(i + 1) % 3], 0.42, Math.floor((at + 0.021) * sr)); }
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * 0.9) * clamp((1.75 - i / sr) / 0.5, 0, 1);
  return finish(out, sr);
}
// A helicopter: every blade slaps the air as it comes round, over the wash of the rotor and the whine of the turbines. hz: slaps a second.
function rotor(sr, rng, { hz, thump, cut, whine, slap }) {
  const secs = 2, k = coef(cut, sr), kh = coef(140, sr), ks = coef(3200, sr), uneven = Array.from({ length: hz * secs }, () => rng.range(0.88, 1.08)); let a = 0, b = 0, c = 0, d = 0;
  const air = loop(sr, secs, () => { a += k * (rng.next() * 2 - 1 - a); b += k * (a - b); c += kh * (b - c); return b - c; }, 1), high = loop(sr, secs, () => { const w = rng.next() * 2 - 1; d += ks * (w - d); return w - d; }, 1), out = new Float32Array(air.length); let max = 1e-6;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, q = t * hz, n = Math.floor(q), u = q - n, s = u / hz, on = uneven[n % uneven.length] * (1 - Math.exp(-s / 0.0018)), turn = 0.8 + 0.2 * Math.sin(TAU * t * hz / 4);
    out[i] = Math.tanh((air[i] * (0.4 + slap * on * Math.exp(-s / 0.017)) + Math.sin(TAU * thump * s) * 0.95 * on * Math.exp(-s / 0.022) * (1 - u) + high[i] * 0.1 * (0.4 + on * Math.exp(-s / 0.012))
      + (Math.sin(TAU * whine * t) + 0.5 * Math.sin(TAU * (whine * 1.5 + 0.5) * t)) * 0.035 + Math.sin(TAU * hz * 6 * t) * 0.07) * turn * 1.15); max = Math.max(max, Math.abs(out[i]));
  }
  for (let i = 0; i < out.length; i++) out[i] *= 0.9 / max;
  return out;
}
// A heavy rocket on its last stretch: no whistle but a rush of air that tears open, and is cut off by the bang.
function rush(sr, rng) {
  const len = 0.8, out = new Float32Array(Math.ceil(len * sr)); let lo = 0, band = 0, lo2 = 0, b2 = 0, rough = 0;
  for (let i = 0; i < out.length; i++) {
    const x = i / sr / len, w = rng.next() * 2 - 1, hz = 620 * Math.pow(2.6, x) * (1 - 0.35 * clamp((x - 0.86) / 0.14, 0, 1)), f = 2 * Math.sin((Math.PI * hz) / sr), g = 2 * Math.sin((Math.PI * hz * 0.31) / sr); if (rng.next() < 0.004) rough = rng.range(0.3, 1); rough *= 0.985;
    lo += f * band; band += f * (w - lo - band * 0.42); lo2 += g * b2; b2 += g * (w - lo2 - b2 * 0.6); out[i] = Math.tanh((band * (0.7 + rough * 0.7) + b2 * 0.8) * Math.pow(x, 1.7) * 1.7) * Math.min(1, i / sr / 0.03, (1 - x) * len / 0.02);
  }
  return finish(out, sr);
}
// A battery of launchers beyond the horizon: one hoarse breath after the other, so close together that they run into a howl.
function farRockets(sr, rng) {
  const len = 4.4, out = new Float32Array(Math.ceil(len * sr)); let at = 0.02;
  for (let g = 0; g < 15 && at < len - 1.4; g++, at += rng.range(0.14, 0.24)) {
    const v = rng.range(0.55, 1), from = rng.range(560, 760), start = Math.floor(at * sr), n = Math.floor(1.35 * sr); let lo = 0, band = 0, k = 0;
    for (let i = 0; i < n && start + i < out.length; i++) { const t = i / sr, w = rng.next() * 2 - 1, f = 2 * Math.sin((Math.PI * from * Math.pow(0.52, t)) / sr); lo += f * band; band += f * (w - lo - band * 0.3); k += coef(240, sr) * (w - k); out[start + i] += (band * 0.5 + k * 1.1) * v * Math.min(1, t / 0.05) * Math.exp(-t / 0.36); }
  }
  for (let i = 0; i < out.length; i++) out[i] *= clamp((len - i / sr) / 0.7, 0, 1);
  return finish(out, sr);
}
// Something with wings that has stopped flying: engines running away, blades beating unevenly, all of it sinking.
function fall(sr, rng) {
  const len = 2.6, out = new Float32Array(Math.ceil(len * sr)), k = coef(1300, sr); let p = 0, q = 0, beat = 0, n1 = 0, n2 = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, x = t / len, w = rng.next() * 2 - 1, hz = 980 * Math.pow(0.33, x) * (1 + 0.035 * Math.sin(TAU * 5.3 * t)); p += (TAU * hz) / sr; q += (TAU * hz * 1.51) / sr; beat += (13 * (1 - 0.55 * x)) / sr; const u = beat - Math.floor(beat); n1 += k * (w - n1); n2 += k * (n1 - n2);
    out[i] = Math.tanh((Math.sin(p) * 0.34 + Math.sin(q) * 0.16 + Math.sin(p * 2) * 0.1 + n2 * (1.1 + 5 * Math.exp(-u / 0.14))) * (0.45 + 0.55 * x) * 1.3) * Math.min(1, t / 0.05) * clamp((len - t) / 0.12, 0, 1);
  }
  return finish(out, sr);
}
// Two of these with different lengths never repeat together. The lull is never less than 40% of the gust, so the field is never dead.
function wind(sr, rng, seconds, turns) {
  let a = 0, b = 0, c = 0, g = 0, k = 0, i = 0; const off = turns.map(() => rng.range(0, TAU)), kc = coef(30, sr);
  return loop(sr, seconds, t => {
    if (i++ % 64 === 0) { // the wind changes slowly
      g = clamp(0.5 + (turns.reduce((v, n, j) => v + Math.sin((TAU * t * n) / seconds + off[j]), 0) / turns.length) * 0.62, 0, 1); k = coef(lerp(270, 640, g), sr);
    }
    a += k * (rng.next() * 2 - 1 - a); b += k * (a - b); c += kc * (b - c); return (b - c) * lerp(0.74, 1, g);
  });
}
// Many batteries on one place: what is left when nobody can tell one shell from the next. Low, deep, never quite even, and without an end.
function thunder(sr, rng) {
  const secs = 9.1, kc = coef(38, sr), knocks = Array.from({ length: 34 }, (_, i) => [((i + rng.range(-0.35, 0.35)) / 34 + 1) % 1 * secs, rng.range(0.3, 1), rng.range(0.1, 0.24)]); let a = 0, b = 0, c = 0, g = 0, k = 0, i = 0;
  return loop(sr, secs, t => {
    if (i++ % 64 === 0) { g = 0.5; for (const [at, v, fall] of knocks) { const d = (((t - at) % secs) + secs) % secs; if (d < 1.4) g += v * Math.min(1, d / 0.03) * Math.exp(-d / fall); } k = coef(190 + 210 * Math.min(1.6, g), sr); }
    a += k * (rng.next() * 2 - 1 - a); b += k * (a - b); c += kc * (b - c); return Math.tanh((b - c) * g * 2.4);
  });
}
// Leaves and dry grass: thousands of small touches, coming and going with the wind.
function leaves(sr, rng) {
  let h1 = 0, h2 = 0, h3 = 0, lo = 0, lo2 = 0, flick = 0, slow = 0; const kh = coef(2300, sr), kl = coef(560, sr), kf = coef(14, sr), ks = coef(0.7, sr);
  return loop(sr, 11.3, () => {
    const w = rng.next() * 2 - 1; h1 += kh * (w - h1); h2 += kh * (h1 - h2); h3 += kh * (h2 - h3); lo += kl * (h3 - lo); lo2 += kl * (h3 - lo - lo2);
    flick += kf * (rng.next() * 2 - 1 - flick); slow += ks * (rng.next() * 2 - 1 - slow);
    return (h3 - lo - lo2) * clamp(0.55 + slow * 55 + Math.abs(flick) * 14, 0.2, 1.8);
  });
}
// A handful of crickets, near and far. Each keeps his own pitch and pace: three or four strokes of the wing, a pause, again.
function crickets(sr, rng) {
  const secs = 8, n = Math.floor(secs * sr), out = new Float32Array(n);
  for (const [hz, every, strokes, gain] of [[4180, 0.43, 4, 1], [4420, 0.57, 3, 0.5], [3960, 0.5, 4, 0.34], [4650, 0.71, 3, 0.22], [4300, 0.37, 3, 0.15]]) {
    const chirps = Math.round(secs / every), beat = 0.034 * rng.range(0.92, 1.1);
    for (let c = 0, rest = 0; c < chirps; c++) {
      if (rest > 0) { rest--; continue; } if (rng.chance(0.06)) rest = rng.int(1, 4); // now and then he stops to listen
      const at = ((c + rng.range(-0.05, 0.05)) * secs) / chirps + 0.02, loud = gain * rng.range(0.8, 1);
      for (let s = 0; s < strokes; s++) {
        const start = Math.floor((at + s * beat) * sr), len = Math.floor(0.017 * sr), v = loud * (0.55 + (0.45 * s) / (strokes - 1)); let ph = 0;
        for (let i = 0; i < len; i++) { const x = i / len; ph += (TAU * hz * (1.015 - 0.045 * x)) / sr; out[(start + i + n) % n] += (Math.sin(ph) + 0.06 * Math.sin(ph * 2)) * Math.pow(Math.sin(Math.PI * Math.sqrt(x)), 1.4) * v; }
      }
    }
  }
  let max = 1e-6; for (const v of out) max = Math.max(max, Math.abs(v)); for (let i = 0; i < n; i++) out[i] *= 0.9 / max;
  return out;
}

// The air raid siren: it winds up, holds and runs down again, two horns that are not quite in tune.
function siren(sr) {
  const out = new Float32Array(Math.ceil(3 * sr)); let p = 0, q = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, up = 1 - Math.exp(-t * 2.4), hz = 210 + 330 * up * (t < 1.7 ? 1 : Math.exp(-(t - 1.7) * 1.1)); p += (TAU * hz) / sr; q += (TAU * hz * 1.19) / sr;
    out[i] = (Math.sin(p) + 0.4 * Math.sin(2 * p) + 0.2 * Math.sin(3 * p) + 0.6 * Math.sin(q) + 0.2 * Math.sin(2 * q)) * Math.min(1, t * 5) * Math.min(1, (3 - t) / 1.1);
  }
  return finish(out, sr);
}

const MAKERS = {
  ...Object.fromEntries(Object.entries(GUNS).map(([k, o]) => [k, (sr, r) => gun(sr, r, { ...o, cut: o.cut * r.range(0.92, 1.08), hz: o.hz * r.range(0.95, 1.05) })])),
  ...Object.fromEntries(Object.entries(BLASTS).map(([k, o]) => [k, (sr, r) => blast(sr, r, { ...o, hz: o.hz * r.range(0.92, 1.08) })])),
  rocket: (sr, r) => sweep(sr, r, { len: 1.1, from: 2600, to: 420, attack: 0.012, hold: 0.12, decay: 0.26, pop: 0.9, popHz: 95 }),
  flak, rush, farRockets, fall,
  rotorBlue: (sr, r) => rotor(sr, r, { hz: 19, thump: 92, cut: 1500, whine: 2210, slap: 3.4 }),
  rotorRed: (sr, r) => rotor(sr, r, { hz: 16, thump: 70, cut: 1050, whine: 1640, slap: 4.2 }),                                                    // bigger blades, slower: you can tell whose it is before you see it
  clank: (sr, r) => finish(add(grains(sr, r, { len: 0.3, n: 4, spread: 0.05, dur: [0.012, 0.045], cut: [620, 1500], ping: 0.8 }), grains(sr, r, { len: 0.2, n: 5, spread: 0.04, dur: [0.002, 0.007], cut: [900, 2600] }), 0.9), sr), // hits on a hull in the air
  crash: (sr, r) => finish(add(blast(sr, r, { len: 3.2, crack: 1.1, body: 0.24, cut: 2700, bodyGain: 1.6, hz: 46, thump: 0.8, thumpDecay: 0.3, rumble: 0.6, rumbleDecay: 0.75, debris: 60, spread: 1.7 }), grains(sr, r, { len: 2.4, n: 34, spread: 1.5, dur: [0.02, 0.09], cut: [260, 1300], ping: 0.7, gain: [0.3, 1], skew: 1.3 }), 0.6, Math.floor(0.05 * sr)), sr),
  missile: (sr, r) => sweep(sr, r, { len: 1.9, from: 3400, to: 700, attack: 0.05, hold: 0.45, decay: 0.42, pop: 0.6, popHz: 120 }),
  tube: (sr, r) => tones(sr, 0.45, [[0, 96, 0.8, 0.07], [0, 178, 0.6, 0.05], [0, 291, 0.4, 0.04], [0, 432, 0.5, 0.045], [0, 571, 0.38, 0.036], [0, 702, 0.26, 0.028]], 0.6, r), // a mortar bomb leaving the barrel
  thud: (sr, r) => blast(sr, r, { len: 1.8, crack: 0, body: 0.2, cut: 520, bodyGain: 1.5, hz: 44, thump: 0.6, thumpDecay: 0.2, rumble: 0.9, rumbleDecay: 0.6, debris: 0, spread: 1 }),
  impact: (sr, r) => sweep(sr, r, { len: 0.09, from: r.range(1500, 2600), to: 500, q: 1.5, attack: 0.0005, decay: 0.014 }),
  ricochet: (sr, r) => { const f0 = r.range(2300, 3400), out = new Float32Array(Math.ceil(0.42 * sr)); let ph = 0; for (let i = 0; i < out.length; i++) { const t = i / sr; ph += (TAU * f0 * (0.34 + 0.66 * Math.exp(-t / 0.16)) * (1 + 0.02 * Math.sin(TAU * 34 * t))) / sr; out[i] = (Math.sin(ph) + 0.3 * Math.sin(ph * 2.01)) * Math.exp(-t / 0.10) * Math.min(1, t / 0.002) + (r.next() * 2 - 1) * Math.exp(-t / 0.003) * 0.6; } return finish(out, sr); },
  snap,
  whistle: (sr, r) => whistle(sr, r, { len: 1.4, from: 1800, to: 700, rise: 12 }),
  jet,
  body: (sr, r) => finish(add(drop(sr, r, { len: 0.26, hz: r.range(72, 92), thump: 0.8, decay: 0.05, noise: 0.9, cut: 620, scuff: 0.22, scuffAt: 0.09, scuffLen: 0.035, attack: 0.004 }), grains(sr, r, { len: 0.2, n: 5, spread: 0.1, dur: [0.002, 0.006], cut: [1500, 3400], ping: 0.25 }), 0.16, Math.floor(0.05 * sr)), sr), // a man and his gear
  debris: (sr, r) => finish(grains(sr, r, { len: 0.6, n: 13, spread: 0.32, dur: [0.004, 0.016], cut: [500, 2600] }), sr),
  glass: (sr, r) => finish(grains(sr, r, { len: 0.7, n: 16, spread: 0.3, dur: [0.004, 0.028], cut: [2300, 5200], ping: 0.75 }), sr),
  stepHard: (sr, r) => finish(drop(sr, r, { len: 0.2, hz: r.range(105, 140), thump: 0.55, decay: 0.022, noise: 1, cut: r.range(1300, 2000), scuff: 0.3, scuffAt: r.range(0.07, 0.1), scuffCut: 3400, scuffLen: 0.02, attack: 0.001 }), sr),
  stepSoft: (sr, r) => finish(drop(sr, r, { len: 0.24, hz: r.range(70, 95), thump: 0.5, decay: 0.03, noise: 0.7, cut: 620, scuff: 0.75, scuffAt: r.range(0.05, 0.08), scuffCut: r.range(1800, 2600), scuffLen: 0.034, attack: 0.006 }), sr),
  crawl: (sr, r) => finish(drop(sr, r, { len: 0.6, hz: 60, thump: 0.1, decay: 0.04, noise: 0.15, cut: 500, scuff: 1, scuffAt: 0.26, scuffCut: r.range(1500, 2100), scuffLen: r.range(0.09, 0.13), attack: 0.02 }), sr),
  gear: (sr, r) => finish(grains(sr, r, { len: 0.22, n: 5, spread: 0.11, dur: [0.002, 0.007], cut: [1700, 3900], ping: 0.4 }), sr), // sling, magazines, buckles
  farGuns,
  hiss: (sr, r) => sweep(sr, r, { len: 1.5, from: 1700, to: 2600, attack: 0.15, hold: 0.4, decay: 0.35 }), // a smoke grenade
  radioInfo: (sr, r) => squelch(sr, r, [[0, 0.055, 0.8]], 1900),
  radioContact: (sr, r) => squelch(sr, r, [[0, 0.03, 0.9], [0.065, 0.085, 1]], 2100),
  radioWarn: (sr, r) => squelch(sr, r, [[0, 0.13, 1]], 1500),
  radioBad: (sr, r) => squelch(sr, r, [[0, 0.09, 1], [0.13, 0.17, 1]], 1050),
  radioGood: (sr, r) => squelch(sr, r, [[0, 0.04, 0.7], [0.07, 0.03, 0.8]], 2600),
  tick: sr => tones(sr, 0.04, [[0, 1900, 0.8, 0.004], [0, 3200, 0.3, 0.002]]),
  select: sr => tones(sr, 0.06, [[0, 1250, 0.8, 0.007], [0, 2500, 0.25, 0.004]]),
  order: sr => tones(sr, 0.13, [[0, 880, 0.8, 0.010], [0.055, 1180, 0.8, 0.012]]),
  deny: sr => tones(sr, 0.16, [[0, 330, 0.9, 0.02], [0.07, 262, 0.9, 0.025]]),
  go: sr => tones(sr, 0.24, [[0, 784, 0.8, 0.014], [0.06, 988, 0.8, 0.014], [0.12, 1318, 0.9, 0.028]]),
  alert: sr => tones(sr, 0.42, [[0, 660, 0.9, 0.05], [0, 1320, 0.25, 0.03], [0.17, 660, 0.9, 0.06], [0.17, 1320, 0.25, 0.03]]),
  landed: sr => tones(sr, 0.36, [[0, 659, 0.7, 0.035], [0, 1318, 0.18, 0.02], [0.1, 988, 0.8, 0.07], [0.1, 1976, 0.14, 0.03]]), // fresh troops are there, or something is finished
  shelling: battery, siren,
  placeTaken: sr => tones(sr, 0.6, [[0, 587, 0.8, 0.09], [0, 1174, 0.22, 0.05], [0.16, 880, 0.9, 0.13], [0.16, 1760, 0.2, 0.06]]),
  placeLost: sr => tones(sr, 0.7, [[0, 528, 0.9, 0.09], [0, 1056, 0.3, 0.05], [0.18, 392, 1, 0.15], [0.18, 784, 0.35, 0.08]]),
  stingWon: (sr, r) => brass(sr, r, 1.5, [[0, 146.8, 1], [0, 220, 0.7], [0.3, 220, 0.8], [0.3, 293.7, 1], [0.3, 370, 0.6]]),
  stingLost: (sr, r) => brass(sr, r, 1.5, [[0, 146.8, 0.8], [0, 220, 0.8], [0, 349.2, 0.6], [0.38, 116.5, 0.8], [0.38, 233.1, 0.7], [0.38, 277.2, 0.8]]),
  engineTracked: (sr, r) => engine(sr, r, true),
  engineWheeled: (sr, r) => engine(sr, r, false),
  engineTruck: (sr, r) => engine(sr, r, false, true),
  barrage, fill, cookoff,
  wind: (sr, r) => wind(sr, r, 9, [1, 3]),
  wind2: (sr, r) => wind(sr, r, 13.7, [1, 2, 5]),
  leaves, crickets, thunder,
};
export const SOUND_NAMES = Object.keys(MAKERS);
export const isLoop = name => ['wind', 'wind2', 'leaves', 'crickets', 'thunder'].includes(name) || name.startsWith('engine') || name.startsWith('rotor');
export function renderSound(name, variant = 0, sampleRate = 44100) { return MAKERS[name](sampleRate, new RNG(hashSeed(name, variant))); }
