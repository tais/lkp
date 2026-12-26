// The second click of a double click is meant for the page of the first one. When another page has come in its place, it presses nothing there. Nor does
// any click from before the new page was drawn: a battle takes a moment to build, and somebody in doubt clicks again.
const SOON = 500, NEAR = 12; // milliseconds and pixels between the two clicks
const FRESH = 80;            // milliseconds after its first picture in which nobody can have aimed at anything on it

// screen(): a word for the page that is on the screen now. Gives a function to call with the time of every frame.
export function guardTwice(win, screen) {
  let last = null, mute = false, shown = null, since = Infinity;
  const stop = e => { if (!mute || (e.type === 'click' && !e.detail)) return; e.preventDefault(); e.stopImmediatePropagation(); }; // a click without a count comes from the keyboard
  win.addEventListener('pointerdown', e => {
    const now = screen(), t = e.timeStamp, again = !!last && t - last.t < SOON && Math.hypot(e.clientX - last.x, e.clientY - last.y) < NEAR, early = t < (now === shown ? since + FRESH : Infinity);
    last = { t, x: e.clientX, y: e.clientY, page: again ? last.page : early ? null : now }; mute = last.page !== now; stop(e);
  }, true);
  for (const type of ['mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu']) win.addEventListener(type, stop, true);
  return t => { const now = screen(); if (now !== shown) { shown = now; since = t; } };
}
