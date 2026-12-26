// Inline SVG icons, drawn as thin line work on a 24 x 24 grid. Units use simplified staff map symbols:
// a frame with the branch mark inside, so they read the same in every list.
const svg = (body, cls = '') => `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
const p = d => `<path d="${d}"/>`;
const solid = d => `<path class="fill" fill-rule="evenodd" d="${d}"/>`;
const dot = (x, y, r = 1.3) => `<circle class="fill" cx="${x}" cy="${y}" r="${r}"/>`;
const ring = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;

const FRAME = p('M2.5 5.5h19v13h-19z');
const CROSS = p('M2.5 5.5l19 13M21.5 5.5l-19 13');
const TRACK = '<rect x="5.5" y="8.5" width="13" height="7" rx="3.5"/>';
const WHEELS = dot(8, 21) + dot(16, 21);
// An army lorry instead of a frame: cloth in three pieces between its hoops, an upright cab with a window, a flat bonnet, three wheels.
const LORRY = solid('M1 6.2q0-.8.8-.8h2.7v8.2H1zM5.5 5.4h3.4v8.2H5.5zM9.9 5.4h2.7q.8 0 .8.8v7.4H9.9zM14.4 7.2h4.2l1.2 3.3 3.2.5v2.6h-8.6zM15.6 8.4v2.2h2.8l-.7-2.2z') + dot(4, 16.8, 2.2) + dot(8.8, 16.8, 2.2) + dot(19.2, 16.8, 2.2);
const MISSILE = p('M4.5 18.5L12 7l7.5 11.5');

const UNITS = {
  rifle: FRAME + CROSS,
  regular: FRAME + CROSS,
  militia: FRAME + p('M2.5 5.5l19 13'),
  assault: FRAME + CROSS + solid('M12 1l3 3.5H9z'),
  mg: FRAME + p('M12 16.5V8M9.2 10.6L12 7.6l2.8 3M9 16.5h6'),
  sniper: FRAME + ring(12, 12, 3.2) + p('M12 7v3M12 14v3M7 12h3M14 12h3'),
  at: FRAME + MISSILE,
  rpg: FRAME + MISSILE + dot(12, 15.5),
  mortar: FRAME + ring(12, 15, 1.8) + p('M12 13.2V7.5M9.8 9.7L12 7.5l2.2 2.2'),
  battery: FRAME + dot(12, 12, 3),
  rockets: FRAME + p('M8.2 11.6L12 8l3.8 3.6M8.2 14.8l3.8-3.6 3.8 3.6') + dot(12, 16.2, 1.2),
  gunship: FRAME + solid('M5.8 8.6L12 12l-6.2 3.4zM18.2 8.6L12 12l6.2 3.4z'),
  uav: FRAME + p('M4.5 11.5h15M12 8.5v7M9.5 15.5h5'),
  patriot: FRAME + p('M4.5 18.5c0-7 3.7-10.5 7.5-10.5s7.5 3.5 7.5 10.5M12 17v-5.6M10 13.4l2-2 2 2'),
  engineer: FRAME + p('M6.5 15.5v-5h11v5M12 10.5v5'),
  drone: FRAME + p('M5.5 10.5l6.5 3.5 6.5-3.5') + dot(12, 14),
  command: FRAME + solid('M2.5 5.5h19v4h-19z') + p('M2.5 18.5V23'),
  technical: FRAME + p('M6 15h12M6 15v-3h4l1.5-2.5H16V12h2v3') + WHEELS,
  mrap: FRAME + TRACK + WHEELS,
  cmdv: FRAME + solid('M2.5 5.5h19v3.6h-19z') + '<rect x="6" y="11" width="12" height="5.4" rx="2.7"/>' + WHEELS,
  aa: FRAME + p('M4.5 18.5c0-7 3.7-10.5 7.5-10.5s7.5 3.5 7.5 10.5') + '<rect x="7.5" y="12.6" width="9" height="3.8" rx="1.9"/>',
  truck: LORRY,
  ifv: FRAME + CROSS + TRACK,
  tank: FRAME + TRACK,
  // Contact kinds that have no unit type of their own.
  infantry: FRAME + CROSS,
  vehicle: FRAME + p('M6 15h12v-4H6z') + WHEELS,
  unknown: FRAME + p('M9.8 10.2a2.2 2.2 0 1 1 3.3 1.9c-.8.5-1.1.9-1.1 1.7') + dot(12, 16.1, 0.9),
};

const SPEAKER = solid('M4 9.5h3.5L12 5v14l-4.5-4.5H4z');
const GLYPHS = {
  // orders
  move: p('M4 12h15M13.5 6.5L19 12l-5.5 5.5'),
  fast: p('M4 6l6 6-6 6M12 6l6 6-6 6'),
  sneak: p('M3 16.5c2.5 0 2.5-3 5-3s2.5 3 5 3 2.5-3 5-3M17 10.5l3 3-3 3'),
  fire: ring(12, 12, 6) + p('M12 3v5M12 16v5M3 12h5M16 12h5'),
  smoke: p('M7 18.5a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.5-1.5 4.8 4.8 0 0 1 0 9.5z'),
  defend: p('M4 9.5a10 10 0 0 1 16 0M4 14.5h16M4 18.5h16M9 14.5v4M15 14.5v4'),
  ambush: p('M3 12s3.5-5.5 9-5.5 9 5.5 9 5.5-3.5 5.5-9 5.5S3 12 3 12zM4.5 20L19.5 4'),
  hold: p('M12 4v11M7 15h10M9 19h6'),
  retreat: p('M20 12H5M10.5 6.5L5 12l5.5 5.5'),
  stop: p('M6.5 6.5h11v11h-11z'),
  go: solid('M7 4.5l12 7.5-12 7.5z'),
  code: ring(12, 12, 8.5) + p('M8.8 16L12 7.5l3.2 8.5M10 13.2h4'),
  // support
  artillery: p('M12 3c2.5 2.5 3 5 3 8v5H9v-5c0-3 .5-5.5 3-8zM9 19h6M9 13h6'),
  screen: p('M3 18h18M5 18c-2-4 1-6 1-9M11 18c-2-4 1-7 1-11M17 18c-2-4 1-6 1-9'),
  recon: p('M12 12L5 6M12 12l7-6M12 12l-7 6M12 12l7 6') + ring(4.5, 5.5, 2) + ring(19.5, 5.5, 2) + ring(4.5, 18.5, 2) + ring(19.5, 18.5, 2),
  airstrike: p('M12 2.5l1.5 6L21 13v2l-7.5-1.5-.5 5 2.5 2v1L12 20.5l-3.5 1v-1l2.5-2-.5-5L3 15v-2l7.5-4.5z'),
  rockets: p('M4 13.5L11.5 6M8.5 17.5L16 10M13 21.5l7.5-7.5M8.2 6h3.3v3.3M12.7 10H16v3.3M17.2 14h3.3v3.3'),
  gunship: p('M3.5 5h15M11 5v3M5.5 11L2 9.5M5 11.2C6 9 8 8 11 8c4.8 0 8 2.6 8 6.3h-8.6C8 14.3 6 13 5 11.2zM9 14.3v3.2M15 14.3v3.2M6.5 17.5h11.5'),
  // squad states
  ready: p('M5 12.5l4.5 4.5L19 7.5'),
  moving: p('M4 12h15M13.5 6.5L19 12l-5.5 5.5'),
  firing: ring(12, 12, 2.5) + p('M12 4v3M12 17v3M4 12h3M17 12h3'),
  pinned: p('M12 3v11M7.5 9.5L12 14l4.5-4.5M4 19h16'),
  shaken: p('M3 12l3-5 4 10 4-10 4 10 3-5'),
  refusing: ring(12, 12, 8.5) + p('M6 6l12 12'),
  broken: p('M6 21V4h11l-3 4 3 4H6'),
  waiting: ring(12, 12, 8.5) + p('M12 7v5l3.5 2'),
  reloading: p('M19 12a7 7 0 1 1-2.2-5.1M19 3.5V8h-4.5'),
  out: p('M4 12h16'),
  destroyed: p('M5 5l14 14M19 5L5 19'),
  // interface
  pause: solid('M7 5h3.5v14H7zM13.5 5H17v14h-3.5z'),
  play: solid('M7 4.5l12 7.5-12 7.5z'),
  sound: SPEAKER + p('M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.7 7.7 0 0 1 0 11'),
  muted: SPEAKER + p('M15.5 9.5l5 5M20.5 9.5l-5 5'),
  alert: p('M12 4L2.5 20h19zM12 10v5') + dot(12, 17.5, 0.9),
  close: p('M6 6l12 12M18 6L6 18'),
  panels: p('M4 5h5v14H4zM15 5h5v14h-5zM11 12h2'),
  menu: p('M4 7h16M4 12h16M4 17h16'),
  expand: p('M6 14.5l6-6 6 6'),
  collapse: p('M6 9.5l6 6 6-6'),
  officer: ring(12, 8, 3.5) + p('M5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5'),
  withdraw: p('M20 6v7a4 4 0 0 1-4 4H5M9.5 12.5L5 17l4.5 4.5'),
  rounds: solid('M5 9c0-2.6 1-4.6 2-5.5 1 .9 2 2.9 2 5.5v2H5zM10 9c0-2.6 1-4.6 2-5.5 1 .9 2 2.9 2 5.5v2h-4zM15 9c0-2.6 1-4.6 2-5.5 1 .9 2 2.9 2 5.5v2h-4z') + p('M5 13.5h4V20H5zM10 13.5h4V20h-4zM15 13.5h4V20h-4z'),
  supply: LORRY,
  dice: p('M5 5h14v14H5z') + dot(9, 9) + dot(15, 15) + dot(12, 12),
  wound: p('M12 6v12M6 12h12'),
  plus: p('M12 5v14M5 12h14'),
  hourglass: p('M6 3.5h12M6 20.5h12M7.5 3.5c0 5 9 6 9 8.5s-9 3.5-9 8.5M16.5 3.5c0 5-9 6-9 8.5s9 3.5 9 8.5'),
  together: p('M3 6l6 4.5M3 18l6-4.5M3 12h15M13.5 7.5L18 12l-4.5 4.5M21 6v12'),
  // how fresh troops travel
  air: p('M12 2.5l1.5 6L21 13v2l-7.5-1.5-.5 5 2.5 2v1L12 20.5l-3.5 1v-1l2.5-2-.5-5L3 15v-2l7.5-4.5z'),
  sea: p('M3 14.5h18l-2.5 5h-13zM7 14.5V10h7v4.5M9.5 10V5.5h2.5V10M14 12h3.5v2.5'),
  road: LORRY,
  // kits, small enough for a square of eighteen pixels: few lines, one clear shape each
  plates: p('M7 3.5L9.5 6h5L17 3.5l3 3.5-2 3v10H6V10L4 7zM9 13h6'),
  optics: p('M2.5 8.5h19v7h-6L12 12.5l-3.5 3h-6z') + dot(7, 12, 1.7) + dot(17, 12, 1.7),
  radios: p('M7.5 9.5h9.5v11.5H7.5zM10 9.5V2.5M10.5 13h3.5') + dot(12.2, 17.2, 1.5),
  grenades: ring(11, 14.5, 6.3) + p('M9 8.3V4.5h4.5v4M13.5 5.5h4l1.5 4'),
  reactive: p('M3 5.5h18v13H3zM3 12h18M9 5.5V12M15 5.5V12M12 12v6.5'),
  // territory kinds
  urban: p('M4 20V9h5V4h6v7h5v9zM9 20v-4M15 20v-5M11 8h2'),
  village: p('M3.5 20v-8L8 8l4.5 4v8zM15 20V5l2.5-2L20 5v15z'),
  industrial: p('M3 20V10l5 3.5V10l5 3.5V10h3V4h3v16z'),
  farmland: p('M12 21V6M12 6c0-1.5 1-2 0-3.5-1 1.5 0 2 0 3.5zM12 11c-3 0-4-1-5-3 3 0 5 1 5 3zM12 11c3 0 4-1 5-3-3 0-5 1-5 3zM12 16c-3 0-4-1-5-3 3 0 5 1 5 3zM12 16c3 0 4-1 5-3-3 0-5 1-5 3z'),
  airfield: p('M3 19L17 5M8 20L20 8M9 15l2-2M12.5 11.5l2-2'),
  port: ring(12, 5.5, 2) + p('M12 7.5V20M7.5 11h9M4.5 14c.5 4 3.5 6 7.5 6s7-2 7.5-6'),
  capital: p('M12 3.5l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.8L6.7 20l1.1-6-4.4-4.2 6-.8z'),
};

// lost: struck out, for a crew that has no vehicle any more.
const STRUCK = '<path class="struck-edge" d="M2 20.5L22 3.5"/><path class="struck" d="M2 20.5L22 3.5"/>';
export const unitIcon = (type, lost = false) => svg((UNITS[type] || UNITS.unknown) + (lost ? STRUCK : ''), 'sym');
export const icon = name => svg(GLYPHS[name] || '');
export const hasIcon = name => name in GLYPHS || name in UNITS;
