// The paper map on the title screen, drawn as SVG: contour lines, a river, a town, and one red pencil mark
// that may or may not still be true. Pure text output, no DOM.
import { fbm, RNG } from '../core/rng.js';

const W = 960, H = 720, CELL = 15;
const n = v => String(Math.round(v * 10) / 10);

// Marching squares: one path of short segments per height level.
function contours(seed) {
  const cols = W / CELL, rows = H / CELL, v = [];
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) v.push(fbm(x * 0.052 + 3, y * 0.052 + 7, seed, 3));
  const at = (x, y) => v[y * (cols + 1) + x], out = [];
  for (let k = 0; k < 9; k++) {
    const lv = 0.3 + k * 0.05; let d = '';
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), e = at(x, y + 1), pts = [];
      const cut = (p, q, px, py, qx, qy) => { if ((p > lv) !== (q > lv)) { const t = (lv - p) / (q - p); pts.push([(px + (qx - px) * t) * CELL, (py + (qy - py) * t) * CELL]); } };
      cut(a, b, x, y, x + 1, y); cut(b, c, x + 1, y, x + 1, y + 1); cut(e, c, x, y + 1, x + 1, y + 1); cut(a, e, x, y, x, y + 1);
      for (let i = 0; i + 1 < pts.length; i += 2) d += `M${n(pts[i][0])} ${n(pts[i][1])}L${n(pts[i + 1][0])} ${n(pts[i + 1][1])}`;
    }
    if (d) out.push(`<path d="${d}" stroke-width="${k % 4 === 0 ? 1.5 : 0.7}"/>`);
  }
  return `<g fill="none" stroke="#b08d62" stroke-linecap="round" opacity=".75">${out.join('')}</g>`;
}
// A hand-drawn loop: a little more than one turn, never quite closing.
export function pencilLoop(rng, cx, cy, r, turns = 1.18) {
  const steps = 26, pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = -1.9 + (i / steps) * Math.PI * 2 * turns, rr = r * (1 + 0.07 * Math.sin(a * 2 + 1) + rng.range(-0.025, 0.025) + 0.08 * (i / steps));
    pts.push([cx + Math.cos(a) * rr * 1.12, cy + Math.sin(a) * rr]);
  }
  let d = `M${n(pts[0][0])} ${n(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) d += `Q${n(pts[i][0])} ${n(pts[i][1])} ${n((pts[i][0] + pts[i + 1][0]) / 2)} ${n((pts[i][1] + pts[i + 1][1]) / 2)}`;
  return d;
}
function town(rng, cx, cy) {
  let s = '';
  for (let row = -2; row <= 2; row++) for (let col = -3; col <= 3; col++) {
    if (rng.chance(0.02 + Math.hypot(row / 3, col / 4) * 0.38)) continue;
    const w = rng.range(15, 26), hh = rng.range(11, 19);
    s += `<rect x="${n(cx + col * 34 - w / 2 + rng.range(-3, 3))}" y="${n(cy + row * 29 - hh / 2 + rng.range(-2, 2))}" width="${n(w)}" height="${n(hh)}"/>`;
  }
  return `<g fill="#4a4a3f" transform="rotate(-9 ${cx} ${cy})">${s}</g>`;
}
export function titleMap(seed = 7) {
  const rng = new RNG(seed), tx = 585, ty = 320; let grid = '';
  for (let x = 80; x < W; x += 120) grid += `M${x} 0V${H}`;
  for (let y = 60; y < H; y += 120) grid += `M0 ${y}H${W}`;
  let nums = ''; for (let x = 80, i = 41; x < W; x += 120, i++) nums += `<text x="${x + 4}" y="14">${i}</text>`;
  for (let y = 60, i = 27; y < H; y += 120, i--) nums += `<text x="${W - 22}" y="${y - 4}">${i}</text>`;
  const road = 'M-10 520C160 470 300 430 430 372S640 300 740 250 880 160 970 150', river = 'M700-10C660 120 780 200 760 330S640 560 700 730';
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><rect width="${W}" height="${H}" fill="#e6dfcc"/>`
    + `<path d="M0 0H330C300 90 210 150 120 170S20 240 0 250zM960 470C860 480 800 560 810 640S860 710 870 720H960z" fill="#c5cda6" opacity=".8"/>`
    + contours(seed)
    + `<path d="${grid}" stroke="#7d8a8c" stroke-width=".6" opacity=".6" fill="none"/><g font-size="11" fill="#6a7577" font-family="ui-monospace,Menlo,Consolas,monospace">${nums}</g>`
    + `<path d="${river}" fill="none" stroke="#8fa9b0" stroke-width="13"/><path d="${river}" fill="none" stroke="#b9ccd0" stroke-width="9"/>`
    + `<path d="${road}" fill="none" stroke="#4a4a3f" stroke-width="7"/><path d="${road}" fill="none" stroke="#efe9d8" stroke-width="4.4"/>`
    + town(rng, tx, ty)
    + `<g fill="none" stroke="#4d8fd6" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M196 596C260 520 330 470 446 424M446 424l-26-3M446 424l-14 23"/><path d="M548 446l-24 13M548 446l5 27"/><path d="M356 640C430 610 500 540 542 458" stroke-dasharray="15 11"/></g>`
    + `<g fill="none" stroke="#d8452e" stroke-width="4.5" stroke-linecap="round" opacity=".9"><path d="${pencilLoop(rng, 628, 276, 42)}"/><path d="M616 263l25 27M641 264l-26 25" stroke-width="5"/><path d="${pencilLoop(rng, 838, 420, 30, 1.05)}" opacity=".42" stroke-dasharray="34 7"/></g>`
    + `<g fill="#d8452e" font-family="'Bradley Hand','Segoe Print','Comic Sans MS',cursive" font-size="25"><text x="566" y="208" transform="rotate(-4 566 208)">MG, 4 min ago</text><text x="850" y="476" opacity=".5" font-size="22" transform="rotate(-3 850 476)">gone?</text></g></svg>`;
}
