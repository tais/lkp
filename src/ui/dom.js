// Small DOM helpers. Every setter remembers what it wrote last, so calling it each frame costs nothing
// when the value has not changed.

// h('button.key', { class, text, html, on: { click }, any: attribute }, ...children)
export function h(tag, props = null, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(' ');
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') setText(el, v);
    else if (k === 'html') el.innerHTML = v; // only ever used for our own icon markup, never for game text
    else if (k === 'class') el.className = el.className ? `${el.className} ${v}` : v;
    else if (k === 'on') for (const [type, fn] of Object.entries(v)) el.addEventListener(type, fn);
    else setAttr(el, k, v === true ? '' : v);
  }
  if (name === 'button' && !(props && props.type)) el.setAttribute('type', 'button');
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}

export function setText(el, value) {
  const v = value === null || value === undefined ? '' : String(value);
  if (el._text === v) return;
  el._text = v; el.textContent = v;
}
export function setClass(el, name, on) {
  const map = el._cls || (el._cls = {}), v = !!on;
  if (map[name] === v) return;
  map[name] = v; el.classList.toggle(name, v);
}
export function setAttr(el, name, value) {
  const map = el._att || (el._att = {}), v = value === null || value === undefined || value === false ? null : String(value);
  if (map[name] === v) return;
  map[name] = v;
  if (v === null) el.removeAttribute(name); else el.setAttribute(name, v);
}
export function setStyle(el, prop, value) {
  const map = el._sty || (el._sty = {});
  if (map[prop] === value) return;
  map[prop] = value; el.style.setProperty(prop, value);
}
export function setHtml(el, html) { if (el._html !== html) { el._html = html; el.innerHTML = html; } }
export const show = (el, on) => setAttr(el, 'hidden', on ? null : '');
export const isShown = el => !el.hasAttribute('hidden');

// Unavailable buttons stay focusable, so their tooltip can still say why.
export function setEnabled(el, on) { setAttr(el, 'aria-disabled', on ? null : 'true'); }
export const isEnabled = el => el.getAttribute('aria-disabled') !== 'true';

// Runs fn on activation unless the button is unavailable. After a mouse click the button lets go of the
// focus, otherwise the space bar would press it again instead of pausing the game.
export function onPress(el, fn, onBlocked = null) {
  el.addEventListener('click', e => {
    const works = isEnabled(el); if (works || onBlocked) e.told = true; // told: ui.js does not have to give a reason, also not when this very press makes the button dim
    if (works) fn(e); else if (onBlocked) onBlocked(e);
    if (e.detail > 0 && el.blur) el.blur();
  });
  return el;
}

// A list whose rows are reused by key. Touches the DOM only for rows that appear, leave or move.
export class KeyedList {
  constructor(parent, create, update) { this.parent = parent; this.create = create; this.update = update; this.rows = new Map(); }
  sync(items, keyOf) {
    const seen = new Set(); let before = null;
    for (let i = 0; i < items.length; i++) {
      const key = keyOf(items[i], i); if (seen.has(key)) continue;
      seen.add(key);
      let row = this.rows.get(key);
      if (!row) { row = this.create(items[i], i); this.rows.set(key, row); }
      this.update(row, items[i], i);
      const want = before ? before.nextSibling : this.parent.firstChild;
      if (row.el !== want) this.parent.insertBefore(row.el, want);
      before = row.el;
    }
    if (this.rows.size > seen.size) for (const [key, row] of this.rows) if (!seen.has(key)) { row.el.remove(); this.rows.delete(key); }
  }
}

// localStorage can be missing, full or blocked. None of that may stop the game.
export function remember(key, value) { try { localStorage.setItem('lkp.' + key, value); } catch { /* not available */ } }
export function recall(key) { try { return localStorage.getItem('lkp.' + key); } catch { return null; } }
