// Keyboard → pad, with keys the player can rebind. Bindings are stored per
// browser; the first key in each list is the one the legend shows.
const DEFAULTS = {
  up: ['arrowup', 'w'],
  down: ['arrowdown', 's'],
  left: ['arrowleft', 'a'],
  right: ['arrowright', 'd'],
  a: ['z', ' '], // Jump
  b: ['x'],      // Run
  start: ['enter'],
  select: ['shift']
};

const STORAGE = 'handheld:keys';

// Escape cancels a rebind, Tab moves focus, F5/F8 are quick save/load.
export const RESERVED = new Set(['escape', 'tab', 'f5', 'f8']);

const ARROWS = { arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→' };

export function keyLabel(key) {
  if (!key) return '—';
  if (key === ' ') return 'Space';
  if (ARROWS[key]) return ARROWS[key];
  return key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
}

const copyDefaults = () =>
  Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, [...v]]));

function loadBindings() {
  const b = copyDefaults();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE)) || {};
    for (const name in b) {
      const list = saved[name];
      if (Array.isArray(list) && list.every((k) => typeof k === 'string')) b[name] = list;
    }
  } catch { /* unreadable storage: play on the defaults */ }
  return b;
}

export class Controls {
  constructor() {
    this.keys = Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, false]));
    this.bindings = loadBindings();
    this.index();

    window.addEventListener('keydown', (e) => this.handleKey(e, true));
    window.addEventListener('keyup', (e) => this.handleKey(e, false));
  }

  // key → pad button, rebuilt whenever the bindings change.
  index() {
    this.byKey = new Map();
    for (const [name, list] of Object.entries(this.bindings)) {
      for (const k of list) this.byKey.set(k, name);
    }
  }

  get customised() {
    return localStorage.getItem(STORAGE) !== null;
  }

  // One key per button once rebound. A key already in use moves here, and the
  // button that loses it takes over this one's old keys, so nothing goes dead.
  rebind(name, key) {
    const previous = this.bindings[name].filter((k) => k !== key);
    for (const [other, list] of Object.entries(this.bindings)) {
      if (other === name || !list.includes(key)) continue;
      const rest = list.filter((k) => k !== key);
      this.bindings[other] = rest.length ? rest : previous;
    }
    this.bindings[name] = [key];
    this.save();
  }

  reset() {
    this.bindings = copyDefaults();
    try { localStorage.removeItem(STORAGE); } catch { /* nothing to undo */ }
    this.index();
    this.releaseAll();
  }

  save() {
    try { localStorage.setItem(STORAGE, JSON.stringify(this.bindings)); } catch { /* private mode */ }
    this.index();
    this.releaseAll();
  }

  releaseAll() {
    for (const name in this.keys) this.keys[name] = false;
  }

  handleKey(e, isDown) {
    // Don't steal keys from real inputs, or from browser shortcuts.
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const name = this.byKey.get(e.key.toLowerCase());
    if (!name) return;
    e.preventDefault(); // no scrolling or button activation from a bound key
    this.keys[name] = isDown;
  }

  // Lets on-screen / 3D buttons drive the same pad as the keyboard.
  setVirtual(name, isDown) {
    if (name in this.keys) this.keys[name] = isDown;
  }
}
