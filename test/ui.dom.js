// A very small stand-in for the browser DOM, just enough to run the interface in Node.
// It counts writes, so tests can check that an unchanged frame touches nothing.
export const writes = { n: 0 };

class Text { constructor(t) { this.data = t; this.parentNode = null; } get textContent() { return this.data; } }

export class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.childNodes = []; this.parentNode = null; this.attrs = {}; this.listeners = {}; this.raw = null;
    this.scrollTop = 0; this.scrollHeight = 0; this.clientHeight = 0; this._classes = new Set(); this.value = ''; this.checked = false;
    const props = this._props = {};
    this.style = new Proxy(props, { set(o, k, v) { writes.n++; o[k] = v; return true; }, get(o, k) { return k === 'setProperty' ? (p, v) => { writes.n++; o[p] = v; } : o[k]; } });
    this.classList = { add: c => { writes.n++; this._classes.add(c); }, remove: c => { writes.n++; this._classes.delete(c); }, contains: c => this._classes.has(c), toggle: (c, on) => { writes.n++; if (on ?? !this._classes.has(c)) this._classes.add(c); else this._classes.delete(c); } };
  }
  get className() { return [...this._classes].join(' '); } set className(v) { writes.n++; this._classes = new Set(v.split(/\s+/).filter(Boolean)); }
  get type() { return this.attrs.type; } get id() { return this.attrs.id; }
  setAttribute(k, v) { writes.n++; if (k === 'class') this.className = v; else this.attrs[k] = String(v); if (k === 'value') this.value = String(v); }
  removeAttribute(k) { writes.n++; delete this.attrs[k]; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; } hasAttribute(k) { return k in this.attrs; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { const l = this.parentNode ? this.parentNode.childNodes : [], i = l.indexOf(this); return l[i + 1] || null; }
  get isConnected() { for (let n = this; n; n = n.parentNode) if (n === document.body) return true; return false; }
  adopt(c) { const n = typeof c === 'string' ? new Text(c) : c; if (n.parentNode) n.parentNode.childNodes.splice(n.parentNode.childNodes.indexOf(n), 1); n.parentNode = this; return n; }
  append(...list) { for (const c of list) { writes.n++; const n = this.adopt(c); this.childNodes.push(n); } }
  insertBefore(c, ref) { writes.n++; const n = this.adopt(c), i = ref ? this.childNodes.indexOf(ref) : -1; if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n); }
  replaceChildren(...list) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = []; this.append(...list); }
  remove() { writes.n++; if (this.parentNode) { const l = this.parentNode.childNodes; l.splice(l.indexOf(this), 1); this.parentNode = null; } }
  get textContent() { return this.childNodes.map(c => c.textContent).join(''); } set textContent(v) { writes.n++; this.childNodes = []; this.raw = null; if (v) { const t = new Text(String(v)); t.parentNode = this; this.childNodes.push(t); } }
  set innerHTML(v) { writes.n++; this.childNodes = []; this.raw = v; if (v) this.childNodes.push(Object.assign(new Text(''), { parentNode: this })); } get innerHTML() { return this.raw || ''; }
  addEventListener(t, fn, opts) { const k = opts === true || (opts && opts.capture) ? `capture ${t}` : t; (this.listeners[k] ||= []).push(fn); } removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter(f => f !== fn); }
  dispatch(type, props = {}) {
    const e = { type, target: this, detail: 1, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...props };
    const path = []; for (let n = this; n; n = n.parentNode) path.push(n);
    for (const n of [...path].reverse()) for (const fn of [...((!e.stopped && n.listeners && n.listeners[`capture ${type}`]) || [])]) fn(e);
    for (const n of path) for (const fn of [...((!e.stopped && n.listeners && n.listeners[type]) || [])]) fn(e);
    return e;
  }
  click(props) { return this.dispatch('click', props); }
  focus() { document.activeElement = this; } blur() { if (document.activeElement === this) document.activeElement = document.body; }
  matches(sel) { return sel === ':focus-visible' ? document.activeElement === this : this.hit(sel); }
  hit(sel) { const m = /^([a-z]*)((?:\.[\w-]+)*)$/i.exec(sel); return !!m && (!m[1] || this.tagName === m[1].toUpperCase()) && m[2].split('.').filter(Boolean).every(c => this._classes.has(c)); }
  querySelectorAll(sel) { const out = []; const walk = n => { for (const c of n.childNodes) if (c instanceof El) { if (c.hit(sel)) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 30, width: 100, height: 30 }; }
  setPointerCapture() {} releasePointerCapture() {}
}

export function installDom({ width = 1440, height = 900 } = {}) {
  writes.n = 0;
  const store = new Map(), win = { listeners: {}, innerWidth: width, innerHeight: height, navigator: { platform: 'MacIntel' } };
  win.addEventListener = El.prototype.addEventListener.bind(win); win.removeEventListener = El.prototype.removeEventListener.bind(win);
  win.dispatch = (type, props = {}) => { const e = { type, target: document.body, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...props }; for (const fn of [...(win.listeners[type] || [])]) fn(e); return e; };
  const doc = { createElement: t => new El(t), activeElement: null, hidden: false, listeners: {} };
  doc.addEventListener = El.prototype.addEventListener.bind(doc); doc.removeEventListener = El.prototype.removeEventListener.bind(doc);
  globalThis.document = doc; globalThis.window = win; win.document = doc; doc.body = new El('body'); doc.activeElement = doc.body;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) } });
  let queue = []; win.requestAnimationFrame = fn => { queue.push(fn); return queue.length; }; win.runFrame = t => { const q = queue; queue = []; for (const fn of q) fn(t); return q.length; }; win.performance = { now: () => win.clock }; win.clock = 0;
  return { win, doc, store };
}
// Is the element on screen, as far as [hidden] goes?
export const shown = el => { for (let n = el; n; n = n.parentNode) if (n.attrs && 'hidden' in n.attrs) return false; return true; };

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export function toHtml(n) {
  if (!(n instanceof El)) return esc(n.data || '');
  const tag = n.tagName.toLowerCase(), attrs = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join(''), style = Object.entries(n._props).map(([k, v]) => `${k}:${v}`).join(';');
  const open = `<${tag}${n._classes.size ? ` class="${n.className}"` : ''}${attrs}${style ? ` style="${esc(style)}"` : ''}${tag === 'input' && n.value ? ` value="${esc(n.value)}"` : ''}>`;
  return tag === 'input' ? open : `${open}${n.raw || ''}${n.childNodes.map(toHtml).join('')}</${tag}>`;
}
