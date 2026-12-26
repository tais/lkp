// Who and what is on the way: arrows at the edge of the battlefield, rings around teams that just came in, and shells and aircraft on the world map.
// Blue pencil for our own people, red for what we have been told about theirs.
import { RED_PENCIL, BLUE_PENCIL, pencilLine, pencilCircle, pencilText } from './pencil.js';
const HALO = 'rgba(20,24,18,0.75)', PALE = '#8dbcf0', PALE_RED = '#ff8f78', NEW_FOR = 9;
const INTO = { west: [1, 0], east: [-1, 0], north: [0, 1], south: [0, -1] };
const SLIDES = [0, -46, 46, -92, 92, -138, 138, -184, 184], slid = new Map(); // pixels along the edge, and which of them an arrow took last
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// list: [{ key, side, edge, x, y (metres, where the road comes in), title, note }]. frame: the part of the screen no panel covers.
// plates: the name plates of the squads, which stay readable: the arrow slides along the edge until it is clear of them, and stays there while it can.
export function drawColumns(ctx, xf, list, frame, time, plates = []) {
  const used = [];
  for (const a of list) {
    const [dx, dy] = INTO[a.edge] || INTO.west, blue = a.side === 'blue', color = blue ? BLUE_PENCIL : RED_PENCIL;
    // Always in view: when the road lies off screen, the arrow sits at the rim and points the way.
    let x = clamp(xf.ox + a.x * xf.scale, frame.left + 16, frame.right - 16), y = clamp(xf.oy + a.y * xf.scale, frame.top + 26, frame.bottom - 30);
    const wide = 78 + Math.max(a.title.length * 8, (a.note || '').length * 7), box = (px, py) => (dx > 0 ? [px, py - 24, px + wide, py + 22] : dx < 0 ? [px - wide, py - 24, px, py + 22] : [px - 14, Math.min(py, py + dy * 60) - 14, px + wide - 50, Math.max(py, py + dy * 60) + 14]);
    let best = Infinity, spot = [x, y, 0]; for (const o of SLIDES) {
      const px = dx ? x : clamp(x + o, frame.left + 16, frame.right - 16), py = dx ? clamp(y + o, frame.top + 26, frame.bottom - 30) : y, b = box(px, py); let c = Math.abs(o) * 6 - (slid.get(a.key) === o ? 320 : 0);
      for (const u of [...plates, ...used]) c += Math.max(0, Math.min(b[2], u[2]) - Math.max(b[0], u[0])) * Math.max(0, Math.min(b[3], u[3]) - Math.max(b[1], u[1])); if (c < best) { best = c; spot = [px, py, o]; }
    }
    if (slid.size > 60) slid.clear(); slid.set(a.key, spot[2]); [x, y] = spot; used.push(box(x, y));
    const push = (Math.sin(time * 3) + 1) * 5, len = 46, x0 = x + dx * push, y0 = y + dy * push;
    pencilLine(ctx, [[x0, y0], [x0 + dx * len, y0 + dy * len]], { color, seed: a.key, width: 5, wobble: 1, arrow: true, head: 17, halo: HALO, alpha: blue ? 1 : 0.85 });
    const right = dx < 0, tx = dx ? x + dx * (len + 24) : x + 22, ty = dy ? y + dy * 24 : y, align = right ? 'right' : 'left';
    pencilText(ctx, a.title, tx, ty - 8, { color: blue ? PALE : PALE_RED, size: 16, halo: HALO, align, rot: 0 });
    if (a.note) pencilText(ctx, a.note, tx, ty + 10, { color: blue ? PALE : PALE_RED, size: 14, halo: HALO, align, rot: 0 });
  }
}
// list: [{ id, x, y, age }]. Where they go from there is on the map already, as their own plan.
export function drawNewcomers(ctx, xf, list) {
  for (const s of list) {
    const a = clamp(1 - (s.age - NEW_FOR + 2) / 2, 0, 1); if (a <= 0) continue;
    const x = xf.ox + s.x * xf.scale, y = xf.oy + s.y * xf.scale, r = 24 + ((s.age * 26) % 26);
    pencilCircle(ctx, x, y, 24, { color: BLUE_PENCIL, seed: s.id, width: 3, halo: HALO, alpha: a }); pencilCircle(ctx, x, y, r, { color: BLUE_PENCIL, seed: s.id, width: 1.6, alpha: a * (1 - (r - 24) / 26) });
    pencilText(ctx, 'just arrived', x, y + 38, { color: PALE, size: 14, halo: HALO, align: 'center', rot: 0, alpha: a });
  }
}
export const isNew = age => age < NEW_FOR;
// World map: shells and aircraft on their way to a battle. How far guns reach is drawn by the map, beneath the names (forceLayer.js).
//
// A battle knows itself which batteries answered a call: every one of them gets a path of its own, from the town where it stands. salvos, what the game
// remembers of the same calls, is only used for a battle that cannot say it.
const flights = [], begun = new WeakSet(), LIFE = 9;
export function flightsOf(battle, world, to) { // of the calls that are on their way now and have not been drawn before
  const S = battle.sides && battle.sides.blue, out = [], town = id => (world.territories || []).find(t => t.id === id); if (!S || !Array.isArray(S.tubes) || battle.phase !== 'live') return out;
  for (const p of S.pendingSupport || []) {
    if (begun.has(p) || p.kind === 'recon') continue; const from = (p.tubes || []).map(id => S.tubes.find(t => t.id === id)).filter(Boolean).map(t => ({ tube: t, at: town(t.territoryId) })).filter(q => q.at); if (!from.length) continue; begun.add(p);
    from.forEach(({ tube, at }, i) => out.push({ key: `${to.id}${tube.id}${Math.round(battle.time * 10)}`, from: { x: at.x, y: at.y }, to: { x: to.x, y: to.y }, town: to.id, kind: p.kind, air: p.kind === 'airstrike' || p.kind === 'gunship', late: i * 0.16, turn: i, many: from.length }));
  }
  return out;
}
export function drawGuns(ctx, camera, world, view, salvos) {
  const now = view.time || 0, blue = '#2f5f96', pale = 'rgba(240,233,216,0.8)', at = t => camera.toScreen(t.x, t.y);
  for (const b of view.battles || []) { const t = b.spec && (world.territories || []).find(q => q.id === b.spec.territoryId); if (t) for (const f of flightsOf(b, world, t)) flights.push({ ...f, at: now }); }
  for (let i = flights.length - 1; i >= 0; i--) if (now - flights[i].at > LIFE || now < flights[i].at) flights.splice(i, 1);
  const told = new Set(flights.map(f => `${f.to.x} ${f.to.y}`)), list = [...flights.map(f => ({ ...f, age: now - f.at, life: LIFE })), ...salvos.filter(s => !told.has(`${s.to.x} ${s.to.y}`))];
  for (const s of list) {
    const a = at(s.from), b = at(s.to), dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, near = len <= 8, turn = s.turn || 0, lift = near ? 24 + turn * 5 : Math.min(90, len * 0.3) * (1 + (turn % 3) * 0.16), side = near ? (turn - ((s.many || 1) - 1) / 2) * 16 : 0;
    const pos = k => (near ? [a.x + side * Math.sin(k * Math.PI), a.y - lift * Math.sin(k * Math.PI)] : [a.x + dx * k, a.y + dy * k - Math.sin(k * Math.PI) * lift]), fade = clamp((s.life - s.age) / 1.5, 0, 1), rocket = s.kind === 'rockets', smoke = s.kind === 'smoke';
    if (!near) { const path = Array.from({ length: 17 }, (_, i) => pos(i / 16)); pencilLine(ctx, path, { color: s.air ? blue : '#8a5a14', seed: s.key, width: s.many > 2 ? 1.9 : 2.4, dash: rocket ? [2, 5] : [7, 6], halo: pale, alpha: 0.95 * fade }); }
    const n = s.air ? 1 : rocket ? 7 : s.many > 3 ? 3 : 4, gap = rocket ? 0.05 : 0.12, speed = rocket ? 0.7 : 0.55;
    for (let i = 0; i < n; i++) {
      const k = ((s.age - (s.late || 0)) * speed - i * gap) % 1.25; if (k <= 0) continue;
      if (k > 1) { // it has come down: a flash that is gone at once
        const u = (k - 1) / 0.12; if (s.air || u > 1) continue; const a = seat(turn * 5 + i), x = b.x + a[0], y = b.y + a[1], r = 3 + 6 * u; ctx.save(); ctx.globalAlpha *= fade * (1 - u); ctx.fillStyle = smoke ? '#f2efe4' : '#ffb347'; ctx.strokeStyle = '#8a3d12'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); if (!smoke) ctx.stroke(); ctx.restore(); continue;
      }
      const [x, y] = pos(k), [px, py] = pos(Math.max(0, k - 0.05)); ctx.save(); ctx.globalAlpha *= fade; if (!s.air) { ctx.strokeStyle = rocket ? 'rgba(90,84,72,0.7)' : 'rgba(58,42,16,0.5)'; ctx.lineWidth = rocket ? 2.6 : 1.6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(x, y); ctx.stroke(); }
      ctx.fillStyle = s.air ? blue : '#3a2a10'; ctx.strokeStyle = pale; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, s.air ? 4.5 : rocket ? 2.4 : 3.2, 0, Math.PI * 2); ctx.stroke(); ctx.fill(); ctx.restore();
    }
  }
}
const seat = i => [Math.sin(i * 12.9) * 13, Math.cos(i * 7.7) * 9]; // where in the town a shell comes down
