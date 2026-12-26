// Where the enemy was last seen. A report on the map is the shape of the people it is about: pale, flat, and fading with
// the age of the sighting. If the player saw them himself, every man stands where he was seen last, in the pose he had.
// If he did not (a report over the radio, a saved game, a glimpse), the shapes of the reported kind and number stand
// loosely around the reported place, and the less certain that place is, the duller they are. A noise has no shape: a small
// smudge with a question mark. The figures themselves are in ShadeBank, see rims.js.
//
// Reads battle.sides.blue.contacts and what Foes remembers of men who were in sight. A contact that moves because of a new
// report takes its old shapes away at once, and a team that is in sight again has none.
import { TAU, clamp, lerp, smooth, dist, angleTo } from '../core/math.js';
import { RimBank, ShadeBank, LineBank, EDGE as LINE, WHEELS, MEN, HOT } from './rims.js';
import { VEHICLE_SHAPE, strokeSymbol } from './sprites.js';
import { seedOf } from './pencil.js';
import { contactLine } from '../ui/format.js';

const PALE = '#d2bdb2', EDGE = '#8e3426', DARK = '#15160f', LIGHT = '#ffe9df', NOTE = '#ffdcd1', TEXT = '"Avenir Next", "Segoe UI", system-ui, sans-serif';
const TOLD = 15, NOISE = 11, GRAB = 17;                    // seconds before the age is told, px radius of a noise, px how far a click may lie from a shape
const KEEP = 10, SAME = 6, ELSE = 12, STALE = 45;          // seconds a man you saw yourself stays where he was whatever is reported, metres within which a report is about the same place, metres from there where a noise gets its own mark, seconds after which that noise is all that is left
const GUN = { mg: 'gpmg', sniper: 'sniper', at: 'rpg', mortar: 'mortar' }, CAR = { tank: 'tank', aa: 'aa', truck: 'truck' };
// How clear a sighting still is: all of it for ten seconds, half after 45, and then a ghost for as long as the report stands.
export const clearness = age => (age <= 10 ? 1 : age <= 45 ? lerp(1, 0.5, (age - 10) / 35) : lerp(0.5, 0.3, smooth(45, 140, age)));
export const ageShort = s => (s < 95 ? `${Math.round(s / 5) * 5} s` : `${Math.round(s / 60)} min`);

export class LastSeen {
  constructor(foes) { this.foes = foes; this.view = foes.view; this.of = new Map(); this.sharp = this.soft = this.haze = this.halo = this.line = null; this.boxes = new Map(); this.drawn = []; }
  dispose() { for (const k of [this.sharp, this.soft, this.haze, this.halo, this.line]) if (k) k.dispose(); this.sharp = this.soft = this.haze = this.halo = this.line = null; this.reset(); }
  reset() { this.of.clear(); this.boxes.clear(); }
  begin() {
    this.drawn.length = 0;
    const { light } = this.view.terrain; if (!this.sharp) { this.sharp = new ShadeBank(light, '#cfbab0', '#8b746a'); this.soft = new ShadeBank(light, '#c2aca2', '#806a61'); this.haze = new ShadeBank(light, '#b5a096', '#756058'); this.halo = new RimBank(light, HOT, 3); this.line = new LineBank(light, LINE, 1.6); }
    for (const k of [this.sharp, this.soft, this.haze, this.halo, this.line]) { k.dpr = this.view.dpr; k.begin(); }
  }

  // Which shapes belong to which report. claims: contact id -> team, from Foes.
  // What you saw with your own eyes is worth more than what somebody says: for ten seconds nothing moves those men, and a noise
  // close by never does. A noise from somewhere else is news and has its own mark there (r.ear), but the men stay where they were until that is long ago.
  look(list, claims, teams) {
    const live = new Set(), now = this.view.nowTime || 0;
    for (const c of list) {
      live.add(c.id); let r = this.of.get(c.id); const back = r && r.team && teams.get(r.team), team = claims.get(c.id), g = team && teams.get(team);
      if ((g && g.men.length) || (back && back.men.length)) { this.of.delete(c.id); continue; }                    // there they are again
      if (g && g.shapes.length && !(r && r.team)) this.of.set(c.id, r = { team, shapes: g.shapes.map(({ m }) => ({ x: m.x, y: m.y, a: m.a, e: m.e, stance: m.stance || 'stand', gun: m.gun, car: m.car ? m.kind : null })), x: c.x, y: c.y, at: c.lastSeen, kind: c.kind });
      if (r && r.team) {
        if (c.visible) { r.x = c.x; r.y = c.y; r.at = c.lastSeen; r.ear = null; continue; }                          // the report is still catching up with what we saw
        const away = dist(c.x, c.y, r.x, r.y); r.ear = c.heard && away > ELSE ? { x: c.x, y: c.y } : null; if (now - r.at < KEEP || away < SAME || (c.heard && (!r.ear || now - r.at < STALE))) { if (!c.heard && away < SAME) r.at = c.lastSeen; continue; } this.foes.forget(r.team); r = null;   // somebody else has seen them since, somewhere else
      }
      const n = c.count > 0 ? clamp(Math.round(c.count), 1, 6) : 1; if (r && r.kind === c.kind && r.n === n && r.heard === !!c.heard && dist(c.x, c.y, r.x, r.y) < 2.5) continue;
      this.of.set(c.id, { team: null, shapes: c.heard ? [] : this.guess(c, n), x: c.x, y: c.y, at: c.lastSeen, kind: c.kind, n, heard: !!c.heard });
    }
    for (const id of this.of.keys()) if (!live.has(id)) this.of.delete(id);
  }
  // People nobody of us has in his eyes: as many as were reported, loosely around the place, looking at our side.
  guess(c, n) {
    const seed = seedOf(c.id), ours = (this.view.battle.squads || []).filter(q => q.side === 'blue' && q.active !== false), to = ours.length ? angleTo(c.x, c.y, ours.reduce((s, q) => s + q.x, 0) / ours.length, ours.reduce((s, q) => s + q.y, 0) / ours.length) : 0, turn = k => to + Math.sin(seed % 97 + k * 2.3) * 0.5;
    if (WHEELS.has(c.kind) || c.airDefence || c.supply) return [{ x: c.x, y: c.y, a: turn(0), e: turn(1), stance: 'stand', gun: null, car: c.airDefence ? 'aa' : c.supply ? 'truck' : CAR[c.kind] || 'technical' }];
    const wide = n < 2 ? 0 : clamp(3 + (c.error || 0) * 0.15, 3.4, 7), first = seed % 7;
    return Array.from({ length: n }, (_, i) => ({ x: c.x + Math.cos(first + i * 2.4) * wide * Math.sqrt((i + 0.4) / n), y: c.y + Math.sin(first + i * 2.4) * wide * Math.sqrt((i + 0.4) / n), a: turn(i), e: 0, stance: i % 3 === 1 ? 'crouch' : 'stand', gun: { key: i === 0 && GUN[c.kind] ? GUN[c.kind] : 'rifle' }, car: null }));
  }

  // ---------- drawing ----------
  // How large a man is drawn: 14 px from head to foot when the whole field is on the screen, and slowly more from there.
  get k() { return Math.pow(Math.max(1, this.foes.size / 10), 0.6); }
  shape(ctx, bank, s, a, lit = false) {
    const v = this.view; if (a <= 0.01) return; ctx.globalAlpha = v.base * Math.min(1, a); const x = v.X(s.x), y = v.Y(s.y); this.drawn.push(x, y);
    if (!s.car) { bank.man(ctx, x, y, s.a, this.k, s.stance, s.gun && s.gun.key, lit); return; }
    for (const b of lit ? [this.halo, bank] : [bank]) b.vehicle(ctx, x, y, s.a, s.e, v.car, v.dpr, 'red', s.car, 'ok', 0);
    if (!lit && a < 0.62) { ctx.globalAlpha = v.base * Math.min(0.65, a * 3); this.line.vehicle(ctx, x, y, s.a, s.e, v.car, v.dpr, 'red', s.car, 'ok', 0); }   // on sand the pale paint of an old one is gone long before the vehicle is
  }
  // doubt: the one wrong report of a moment in the replay, always clear and with a question mark.
  draw(ctx, list, view, now, dt, doubt = false) {
    const v = this.view, notes = [], far = v.symbols > 0.5, hot = view && (view.hoverContact ?? (view.cue && view.cue.contactId)); ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; this.boxes.clear();
    for (const c of list) {
      const r = this.of.get(c.id); if (!r) continue; r.a = Math.min(1, (r.a ?? (r.team ? 1 : 0)) + dt * 4 + (doubt ? 1 : 0)); const lit = doubt || hot === c.id, at = r.team ? r.at : c.lastSeen, age = doubt || c.visible || at === undefined ? 0 : Math.max(0, now - at), a = r.a * (lit ? 1 : clearness(age)), b = this.box(r); if (b.x1 < -60 || b.y1 < -40 || b.x0 > v.w + 60 || b.y0 > v.h + 40) continue; this.boxes.set(c.id, b);
      const ask = doubt || (c.kind === 'unknown' && !r.team); if (r.heard && !far) this.noise(ctx, b.x, b.y, a, lit);
      else if (far) this.sign(ctx, c, b.x, b.y, a);
      else for (const s of r.shapes) this.shape(ctx, r.team ? this.sharp : c.error > 12 ? this.haze : this.soft, s, lit ? 1 : 0.62 * a * (r.team ? 1 : lerp(0.85, 1, clamp(c.confidence ?? 0.8, 0, 1))), lit);
      if (r.ear && !far) this.noise(ctx, v.X(r.ear.x), v.Y(r.ear.y), r.a, lit); v.placed.push(...this.rooms(r)); if (ask && !far && !r.heard) this.ask(ctx, b.x, b.y0 - 9, Math.max(0.75, a));
      if (lit || age > TOLD || c.airDefence) notes.push({ c, r, b, a, lit, age });
    }
    for (const { c, r, b, a, lit, age } of notes) if (!lit) { // how long ago, and nothing else. Air defence keeps its name: it decides whether anything of ours can fly
      const text = c.airDefence ? 'air defence' : ageShort(age), w = text.length * 6.4 + 4, [x, y] = v.fit((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, w, 14, this.beside(r, b, w, 14), 'c' + c.id, w * 9); if (x === null) continue;
      ctx.font = `600 12px ${TEXT}`; ctx.globalAlpha = v.base * Math.max(0.8, a); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(16,16,12,0.85)'; ctx.strokeText(text, x, y); ctx.fillStyle = NOTE; ctx.fillText(text, x, y); v.hits.push({ kind: 'contact', id: c.id, x: x - w / 2, y: y - 8, w, h: 16 });
    }
    for (const { c, b, lit } of notes) if (lit) this.card(ctx, c, b, now, doubt);
    ctx.restore();
  }
  around(b, w, h) { const X = (b.x1 - b.x0) / 2 + w / 2 + 3, Y = (b.y1 - b.y0) / 2 + h / 2 + 2; return [[0, Y], [X, 0], [-X, 0], [0, -Y], [X, Y], [-X, Y], [X, -Y], [-X, -Y]]; }
  // For the age: first right under or beside one of the men, the lowest first, and only then beside all of them. A time that hangs loose is read as part of a house.
  beside(r, b, w, h) {
    const mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2, l = r.shapes.length > 1 && this.view.symbols <= 0.5 ? this.rooms(r).map(([x, y, p, q]) => ({ x: x + p / 2 - mx, y: y + q / 2 - my, X: p / 2 + w / 2 + 2, Y: q / 2 + h / 2 + 1 })).sort((p, q) => q.y - p.y).slice(0, 3) : [];
    return [...l.map(s => [s.x, s.y + s.Y]), ...l.flatMap(s => [[s.x + s.X, s.y], [s.x - s.X, s.y]]), ...this.around(b, w, h)];
  }
  // Everything we know about it, with the mouse on it: what, how many, when, how sure, and who says so.
  card(ctx, c, b, now, doubt) {
    const v = this.view, who = !doubt && c.sourceSquadId && v.battle.squad(c.sourceSquadId), l = contactLine({ kind: c.kind, count: c.count || 0, error: c.error || 1, visible: c.visible, heard: c.heard, confidence: c.confidence ?? 0.5, lastSeen: c.lastSeen ?? now }, now, who && who.side === 'blue' ? who.name : ''), title = c.airDefence ? 'Air defence' : c.supply ? 'Supply truck' : l.title, rows = doubt ? [`Reported: ${title.charAt(0).toLowerCase()}${title.slice(1)}`] : [title, l.detail];
    ctx.font = `600 12px ${TEXT}`; const w = Math.ceil(Math.max(...rows.map(t => ctx.measureText(t).width))) + 20, h = rows.length * 15 + 7, [x, y] = v.fit((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, w, h, this.around(b, w, h + (doubt ? 26 : 0)), 'card' + c.id), X = clamp(x, w / 2 + 4, Math.max(w / 2 + 4, v.w - w / 2 - 4));
    ctx.globalAlpha = v.base * 0.9; ctx.fillStyle = DARK; ctx.beginPath(); ctx.roundRect(X - w / 2, y - h / 2, w, h, 3); ctx.fill(); ctx.globalAlpha = v.base; ctx.fillStyle = EDGE; ctx.fillRect(X - w / 2, y - h / 2, 3, h);
    rows.forEach((t, i) => { ctx.font = `${i ? 500 : 600} 12px ${TEXT}`; ctx.fillStyle = i ? '#cfcabb' : LIGHT; ctx.fillText(t, X + 1, y - h / 2 + 11 + i * 15); });
  }
  ask(ctx, x, y, a) { ctx.font = `800 17px ${TEXT}`; ctx.globalAlpha = this.view.base * a; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(16,16,12,0.85)'; ctx.strokeText('?', x, y); ctx.fillStyle = NOTE; ctx.fillText('?', x, y); }
  // Heard and not seen: somewhere around here. Two ripples and a question mark, never wider than 26 px.
  noise(ctx, x, y, a, lit) {
    const v = this.view; ctx.fillStyle = DARK; for (const [r, k] of [[NOISE, 0.16], [NOISE * 0.72, 0.2]]) { ctx.globalAlpha = v.base * a * k * (lit ? 1.8 : 1); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); }
    ctx.strokeStyle = PALE; ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.globalAlpha = v.base * a * 0.8; ctx.beginPath(); for (const [r, w] of [[6.5, 0.62], [10, 0.5]]) for (const s of [0, Math.PI]) { ctx.moveTo(x + Math.cos(s - w) * r, y + Math.sin(s - w) * r); ctx.arc(x, y, r, s - w, s + w); } ctx.stroke();
    ctx.font = `800 13px ${TEXT}`; ctx.globalAlpha = v.base * Math.max(0.6, a); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(16,16,12,0.75)'; ctx.strokeText('?', x, y + 0.5); ctx.fillStyle = LIGHT; ctx.fillText('?', x, y + 0.5);
  }
  sign(ctx, c, x, y, a) { // the whole country on the screen: only a flat sign
    ctx.globalAlpha = this.view.base * a * 0.75; ctx.fillStyle = '#c9523c'; ctx.beginPath(); ctx.moveTo(x, y - 10); ctx.lineTo(x + 11, y); ctx.lineTo(x, y + 10); ctx.lineTo(x - 11, y); ctx.closePath(); ctx.fill(); ctx.strokeStyle = LIGHT; ctx.lineWidth = 1.1;
    if (c.kind === 'unknown' || c.heard) { ctx.fillStyle = LIGHT; ctx.font = `700 11px ${TEXT}`; ctx.fillText('?', x, y); } else strokeSymbol(ctx, c.airDefence ? 'aa' : c.supply ? 'truck' : c.kind, x, y, 5);
  }
  // The room each of them takes on the screen, as [x, y, w, h].
  rooms(r) { if (r.shapes.length < 2 || this.view.symbols > 0.5) { const b = this.box(r); return [[b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0]]; } return r.shapes.map(s => { const b = this.box({ shapes: [s] }); return [b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0]; }); }
  // Their place on the screen, with the middle.
  box(r) {
    const v = this.view, { k } = this, b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, x: 0, y: 0 }, add = (x, y, q, up = q, down = q) => { b.x0 = Math.min(b.x0, x - q); b.y0 = Math.min(b.y0, y - up); b.x1 = Math.max(b.x1, x + q); b.y1 = Math.max(b.y1, y + down); };
    if (!r.shapes.length || v.symbols > 0.5) add(v.X(r.x), v.Y(r.y), NOISE); else for (const s of r.shapes) if (s.car) add(v.X(s.x), v.Y(s.y), v.car * (VEHICLE_SHAPE[s.car] || VEHICLE_SHAPE.mrap).half * 0.8); else add(v.X(s.x), v.Y(s.y), ...(MEN[s.stance] || MEN.stand).map(q => q * k)); b.x = (b.x0 + b.x1) / 2; b.y = (b.y0 + b.y1) / 2; return b;
  }
  // How far the mouse is from it, in px, for picking: 0 on a shape, Infinity when nothing of it is drawn.
  reach(id, mx, my) {
    const v = this.view, r = this.boxes.has(id) && this.of.get(id); if (!r) return Infinity; if (!r.shapes.length || v.symbols > 0.5) return Math.max(0, Math.hypot(v.X(r.x) - mx, v.Y(r.y) - my) - NOISE);
    let d = r.ear ? Math.max(0, Math.hypot(v.X(r.ear.x) - mx, v.Y(r.ear.y) - my) - NOISE) : Infinity; for (const s of r.shapes) d = Math.min(d, Math.max(0, Math.hypot(v.X(s.x) - mx, v.Y(s.y) - my) - (s.car ? v.car * 2.4 : 6.5 * this.k))); return d;
  }
}
export const near = GRAB;
