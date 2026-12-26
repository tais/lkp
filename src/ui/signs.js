// The few signs only the battle screen needs, on the same 24 x 24 grid and in the same thin lines as icons.js.
const svg = body => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
const p = d => `<path d="${d}"/>`, solid = d => `<path class="fill" d="${d}"/>`;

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
