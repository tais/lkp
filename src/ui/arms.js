// Weapons from the side and men in a few postures, solid shapes for the cards of a selected squad. Weapons lie in a box of 60 x 16, men in one of 16 x 16.
const gun = (...d) => `<svg class="arm" viewBox="0 0 60 16" aria-hidden="true" focusable="false">${d.map(p => `<path fill-rule="evenodd" d="${p}"/>`).join('')}</svg>`;
const man = (x, y, r, d) => `<svg class="fig" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="${x}" cy="${y}" r="${r}"/><path d="${d}"/></svg>`;
const BIPOD = 'M43 7l-3.4 8h1.5l2.5-6 2.5 6h1.5L44.2 7z';

const ARMS = {
  carbine: gun('M6 5.2h8l1 1h3V4.9h3.6V3.2h7v1.7H33v-.3h9v1.1h10v1.3H42v1.1h-9V8h-4l1.2 5.6h-3.4L25.2 8.4h-2.6L21 12.4h-3l1-4h-4L10 10.6H6z'),
  rifle: gun('M4 5.8l11-.6h5V4h13v.8h6V3.6h1.4v1.2H54V6H40v1.4h-8V8h-2l3 5.4-3 1.4-3.6-6.2h-3L21.6 12.6h-3l1-4.2h-4L4 10.8z'),
  smg: gun('M12 5.2h6l1 1h3V4.8h13v.4h15v3.4H35v-.4h-2.6l.6 6h-3.2l-.6-6h-3L24.8 12h-3l1-4H19l-3 2.4h-4z'),
  shotgun: gun('M3 6.4l12-1.6h11v.3h29v1.5H27v.4h22v1.9H27v-.4h-6.6l-1.6 1.6C14 11 9 12.4 3 14z'),
  lmg: gun('M2 5h10l1 1h4V3.8h16v1.4h24v1.4H36v1.2h-5V14h-8V8h-2.6l-1.6 4.4h-3l1-4.4H12l-5 2.6H2z', BIPOD),
  gpmg: gun('M1 4.6h11v1h4V3h19v1.8h24v1.8H36V9h-7l2 4.6-7 .8L22.6 9h-2.4l-1.8 4h-3l1.2-4.4H12L7 10.8H1z', BIPOD),
  dmr: gun('M2 5.8h13l1-.5h3V4.2h2V1.6h12v2.6h-2v1.1h7v.4h20V7H38v1.2h-8v4h-4v-4h-3.4L21 12.4h-3l.8-4h-4L7 11.2H2z'),
  sniper: gun('M1 6h12l2-.6h3V4.2h2.4V1.2h15v3H33v1.2h5V6h17v-.7h4v2.5h-4V7H38v1.2h-9v2.4h-4.6V8.2h-3L19.6 12h-3l.8-3.8H14L7 11.4H1z', BIPOD),
  atgm: gun('M4 4h3v.8h41V4h3v6.6h-3v-.8H7v.8H4zM19 .8h10v3H19z', 'M26 10.4L18.6 16h2.2l6.4-4.6L33.6 16h2.2l-7.4-5.6z'),
  rpg: gun('M2 5.2l4 1.2h32v-.8l7-2.2 9 3.8v.8l-9 3.6-7-2V8.8H31l1 4.4h-2.8L28 8.8h-4l.6 4h-2.8l-.8-4H6L2 10z'),
  mortar: gun('M12 13.6h17v2H12z', 'M17.6 12.6L40.4.6l2.4 3.8L20.8 14z', 'M37 5l7.4 10.6h-2.2L34.4 6.6z'),
  hmg: gun('M4 5.2h5v1.2h4V3.6h22v2.2h22v2.4H35v1.6h-8V14h-9V9.8h-5L9.4 12H5.8L8 8.4H4z'),
  autocannon: gun('M3 3.6h15v9H3z', 'M18 6.4h32v3H18z', 'M50 5h6v5.8h-6z'),
  tankgun: gun('M2 3h13v10.4H2z', 'M15 6h43v4.2H15z', 'M31 4.6h9v7h-9z'),
  aagun: gun('M3 2.8h13v10.8H3z', 'M16 3.8h38v2.4H16z', 'M16 10h38v2.4H16z', 'M54 3h4v4h-4z', 'M54 9.2h4v4h-4z'),
};
export const armIcon = key => ARMS[key] || ARMS.carbine;

const MEN = {
  stand: man(8, 2.7, 2, 'M5.2 5.3h5.6l.7 5h-1.4V15.4H8.6v-4.6H7.4v4.6H5.9V10.3H4.5z'),
  crouch: man(8.6, 4.4, 2, 'M5.8 7h5.2l1 3.4 1.8.6v4.4h-2V12.4l-2.6-.6-2.2 3.6H3.2V13.6h2.2l1-2.2z'),
  prone: man(13.2, 9, 2, 'M.6 11.6l10-2.8v4L.6 13.8z'),
  crew: man(8, 5, 2.7, 'M2.6 15.4c0-4 2-6.4 5.4-6.4s5.4 2.4 5.4 6.4z'),
  dead: man(2.8, 12.2, 2, 'M5.2 11l6 .6 4.4-1.2.4 1.4-3 1 2.6 1.4H5.2z'),
};
// How he holds himself: his own stance, as long as he is up. aboard: head and shoulders in a hatch.
export const figure = (s, aboard = false) => MEN[s.state === 'dead' || s.state === 'down' ? 'dead' : aboard ? 'crew' : s.state === 'pinned' || s.stance === 'prone' ? 'prone' : s.stance === 'crouch' || s.state === 'panicked' ? 'crouch' : 'stand'];

const small = d => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${d}</svg>`;
export const LOADS = {
  frag: small('<circle class="fill" cx="11" cy="15" r="6.4"/><path class="fill" d="M8.8 4h4.6v3.6H8.8z"/><path d="M13.4 5h4l1.6 5"/>'),
  smoke: small('<path class="fill" d="M7 18.5a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.5-1.5 4.8 4.8 0 0 1 0 9.5z"/>'),
  charge: small('<path class="fill" d="M4 9.5h5v9H4zM10 9.5h5v9h-5zM16 9.5h4.5v9H16z"/><path d="M6.5 9V6h11V3"/>'),
  rocket: small('<path class="fill" d="M12 2c2 2 2.8 4.4 2.8 7v7l3 3.6v2H6.2v-2l3-3.6V9c0-2.6.8-5 2.8-7z"/>'),
  plate: small('<path class="fill" fill-rule="evenodd" d="M3 5h18v14H3zM5 7v4h6V7zM13 7v4h6V7zM5 13v4h6v-4zM13 13v4h6v-4z"/>'),
  crate: small('<path class="fill" fill-rule="evenodd" d="M3 6h18v13H3zM5 8v2h14V8z"/>'),
};
export const GAUGES = {
  nerve: small('<path d="M6 21V4"/><path class="fill" d="M6 4.5h12.5l-3.5 4 3.5 4H6z"/>'),
  fire: small('<path d="M4 4l5.5 5.5M20 4l-5.5 5.5M12 2v7"/><path class="fill" d="M5 21c0-4.5 3-7.5 7-7.5s7 3 7 7.5z"/>'),
  cover: small('<path class="fill" d="M12 2.5l8 3v6c0 5-3.2 8.4-8 10-4.8-1.6-8-5-8-10v-6z"/>'),
  range: small('<path d="M3 12h18M3 7v10M21 7v10M7 9l-3.5 3L7 15M17 9l3.5 3-3.5 3"/>'),
};
