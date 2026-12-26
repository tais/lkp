// The few signs only the battle screen and the main menu need, on the same 24 x 24 grid and in the same thin lines as icons.js.
const svg = body => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
const p = d => `<path d="${d}"/>`, solid = d => `<path class="fill" d="${d}"/>`, dots = (...at) => at.map(x => `<circle class="fill" cx="${x}" cy="12" r="2.3"/>`).join('');
const scales = (ours, his) => svg(solid(`M5 20v-${ours}h5.5v${ours}z`) + `<path class="fill his" d="M13.5 20v-${his}H19v${his}z"/>`); // two columns, ours and his

export const SIGNS = {
  // Who leads: a bare head is you, a helmet is the lieutenant.
  you: svg('<circle cx="12" cy="8" r="3.6"/>' + p('M4.8 20.5c0-4.4 3-7 7.2-7s7.2 2.6 7.2 7')),
  him: svg(solid('M4 13.5a8 8.6 0 0 1 16 0z') + p('M2.4 13.6h19.2M7 14c.3 3.6 2 5.6 5 5.6s4.7-2 5-5.6')),
  // Everybody down to the doors, or on every floor again.
  ground: svg(p('M4 21V8l8-5 8 5v13zM12 8.5v7M8.8 12.5l3.2 3.3 3.2-3.3') + solid('M4 18h16v3H4z')),
  floors: svg(p('M4 21V8l8-5 8 5v13zM12 17.5v-7M8.8 13.5L12 10.2l3.2 3.3')),
  // The dialogs in the top bar.
  situation: svg(p('M6 21V3.5M6 4.5h12l-3 4 3 4H6')),
  help: svg(p('M3 16.5l5-4.5-5-4.5M9.5 16.5l5-4.5-5-4.5M20.5 4v16')),
  radio: svg(p('M7 9.5h10v11.5H7zM9.5 9.5V2.5M10 13h4M10 16h4M18.5 4.2a4.6 4.6 0 0 1 0 5.6')),
  // Battles in the top bar.
  swords: svg(p('M4 4l12.5 12.5M20 4L7.5 16.5M14.5 19.5l5-5M4.5 14.5l5 5M17 17l3 3M7 17l-3 3')),
};
// One objective as a flag on a pole. The cloth has two halves, so a contested place can show both sides.
export const FLAG = `<svg class="flag" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="pole" d="M7 20.5V4"/><path class="fly" d="M7.6 4.6h5.2v8H7.6z"/><path class="hoist" d="M12.8 4.6H18v8h-5.2z"/></svg>`;
// The main menu. A mission is one spot on the map. A circle with a cross in it would read as closing something.
export const MENU_SIGNS = {
  goOn: svg(solid('M7 4.5l12 7.5-12 7.5z')),
  campaign: svg(p('M3 6l6-2.5L15 6l6-2.5V18l-6 2.5L9 18l-6 2.5zM9 3.5V18M15 6v14.5')),
  mission: svg('<circle cx="12" cy="12" r="6.6"/><circle class="fill" cx="12" cy="12" r="1.5"/>' + p('M12 2.6v5.2M12 16.2v5.2M2.6 12h5.2M16.2 12h5.2')),
  help: svg('<circle cx="12" cy="12" r="8.7"/>' + p('M9.4 9.8a2.7 2.7 0 1 1 4 2.4c-1 .6-1.4 1.1-1.4 2') + '<circle class="fill" cx="12" cy="16.9" r="1.05"/>'),
  back: svg(p('M14.5 5.5L8 12l6.5 6.5')),
  attack: svg(p('M3 12h12.5M10.5 6.5L16 12l-5.5 5.5M20.5 4.5v15')),
  defend: svg(p('M12 3.5l7.5 2.6v5.4c0 4.6-3 7.6-7.5 9-4.5-1.4-7.5-4.4-7.5-9V6.1z')),
  small: svg(dots(12)), normal: svg(dots(8.2, 15.8)), large: svg(dots(5, 12, 19)), // as a staff map counts: one, two, three
  weaker: scales(15, 7), even: scales(12, 12), stronger: scales(7, 15),
  foe: svg(p('M2.5 5.5h19v13h-19z')), // a frame with nothing in it: nobody has seen them yet
  day: svg('<circle cx="12" cy="12" r="4"/>' + p('M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7')),
  night: svg(p('M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1z')),
};
