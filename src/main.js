if (import.meta.env.DEV) {
  import("react-grab");
}

import './style.css';
import '@phosphor-icons/web/regular';

import { Emulator } from './emulator.js';
import { saveROM, loadSavedROM, clearROM } from './rom-store.js';
import { loadLibrary, fetchCartridge } from './library.js';

// --- The console ------------------------------------------------------------

const emulator = new Emulator();

// The emulator's own 256x240 canvas goes straight into the shell at 1:1, so
// nothing resamples the picture on its way to the glass.
document.querySelector('#screen-well').append(emulator.getCanvas());

// --- Power ------------------------------------------------------------------

const powerBtn = document.querySelector('#power-btn');
const powerLed = document.querySelector('#power-led');

function setPower(on) {
  emulator.setPower(on);
  powerBtn.setAttribute('aria-checked', String(on));
  powerLed.classList.toggle('is-on', on);
  syncControls();
}

powerBtn.addEventListener('click', () => setPower(!emulator.powered));

// --- Physical keys ----------------------------------------------------------

const keyEls = [...document.querySelectorAll('[data-btn]')];
for (const el of keyEls) el.classList.add('key');

let heldKey = null;

function releaseHeldKey() {
  if (!heldKey) return;
  emulator.controls.setVirtual(heldKey.dataset.btn, false);
  heldKey = null;
}

for (const el of keyEls) {
  el.addEventListener('pointerdown', (e) => {
    // Keeps the key from taking focus, so a later Space (mapped to A) does not
    // re-trigger whichever key was clicked last.
    e.preventDefault();
    releaseHeldKey();
    heldKey = el;
    emulator.controls.setVirtual(el.dataset.btn, true);
  });
}

// Released on the window so dragging off a key still lets go of it.
window.addEventListener('pointerup', releaseHeldKey);
window.addEventListener('pointercancel', releaseHeldKey);
window.addEventListener('blur', releaseHeldKey);

// Keys sink whether they were pressed by mouse or keyboard, since both paths
// end up in the same pad state.
function syncKeys() {
  const keys = emulator.controls.keys;
  for (const el of keyEls) {
    el.classList.toggle('is-pressed', !!keys[el.dataset.btn]);
  }
}

// --- Legend feedback --------------------------------------------------------

// Each legend row lights up while its key is held, so the mapping is provable.
const legendRows = [...document.querySelectorAll('.keys li')];
const LEGEND_KEYS = [['up', 'down', 'left', 'right'], ['a'], ['b'], ['start']];

function updateLegend() {
  const keys = emulator.controls.keys;
  legendRows.forEach((row, i) => {
    const live = LEGEND_KEYS[i].some((k) => keys[k]);
    row.classList.toggle('is-live', live);
  });
}

// --- Cartridge --------------------------------------------------------------

const playBtn = document.querySelector('#play-btn');
const ejectBtn = document.querySelector('#eject-btn');
const fileBtn = document.querySelector('#file-btn');
const transport = document.querySelector('#transport');
const nowPlaying = document.querySelector('#now-playing');
const statusEl = document.querySelector('#status');
const fileInput = document.querySelector('#rom-input');
const picker = document.querySelector('#picker');

// Status lines are momentary: each one replaces the last and then clears
// itself, so a stale "removed" never sits under a running game.
const STATUS_LIFETIME = 3000;
let statusTimer = null;

const setStatus = (t) => {
  clearTimeout(statusTimer);
  statusEl.textContent = t || '';
  if (t) statusTimer = setTimeout(() => setStatus(''), STATUS_LIFETIME);
};

// The console arrives switched on, so a cartridge plays the moment it goes in.
// Audio stays suspended until the first real gesture; every path that starts a
// game calls setPower again, which resumes it.
setPower(true);

function syncControls() {
  const empty = emulator.state === 'NO_ROM';

  // The shelf and the transport trade places: pick a game and the choosing is
  // over, eject and it is on offer again.
  transport.hidden = empty;
  picker.hidden = !empty;
  if (empty) return;

  nowPlaying.textContent = emulator.romName || 'Cartridge';
  playBtn.textContent = emulator.state === 'RUNNING' ? 'Restart' : 'Press start';
}

async function acceptROMFile(file) {
  if (!file) return;
  if (!/\.nes$/i.test(file.name)) {
    setStatus('Not a .nes file');
    return;
  }
  const name = file.name.replace(/\.nes$/i, '');
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (emulator.loadROM(bytes, name)) {
    await saveROM(name, bytes);
    markActive(null);          // a hand-picked file is not one of ours
    setStatus(`${name} inserted`);
    setPower(true);
    emulator.start();
  } else {
    setStatus('Could not read that cartridge');
  }
  syncControls();
}

fileBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => acceptROMFile(e.target.files[0]));

// --- The stocked shelf ------------------------------------------------------

const shelfList = document.querySelector('#shelf-list');
const shelfEmpty = document.querySelector('#shelf-empty');
const menuItems = [];

// Only the cartridge actually in the slot reads as selected.
function markActive(title) {
  for (const item of menuItems) {
    item.setAttribute('aria-pressed', String(item.dataset.title === title));
  }
}

async function insertFromShelf(game, item) {
  if (item.disabled) return;
  for (const i of menuItems) i.disabled = true;
  setStatus(`Loading ${game.title}`);

  try {
    const bytes = await fetchCartridge(game.file);
    if (!emulator.loadROM(bytes, game.title)) {
      setStatus('Could not read that cartridge');
      return;
    }
    await saveROM(game.title, bytes);
    markActive(game.title);
    setStatus(`${game.title} inserted`);
    // Picking a game switches the console on; the click is a real gesture, so
    // audio is allowed to start here too.
    setPower(true);
    emulator.start();
  } catch (err) {
    console.error('Shelf load failed:', err);
    setStatus('Could not load that game');
  } finally {
    for (const i of menuItems) i.disabled = false;
    syncControls();
  }
}

loadLibrary().then((games) => {
  if (!games.length) {
    // Only whoever runs the site can stock the shelf, so only they get told how.
    if (import.meta.env.DEV) {
      shelfEmpty.textContent =
        'Shelf empty. Add a .nes to public/roms/ and list it in library.json.';
    }
    return;
  }

  shelfEmpty.hidden = true;

  for (const game of games) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'menu__item';
    item.dataset.title = game.title;
    item.setAttribute('aria-pressed', 'false');

    const label = document.createElement('span');
    label.textContent = game.title;
    item.append(label);

    if (game.note) {
      const note = document.createElement('span');
      note.className = 'menu__note';
      note.textContent = game.note;
      item.append(note);
    }

    item.addEventListener('click', () => insertFromShelf(game, item));

    const row = document.createElement('li');
    row.append(item);
    shelfList.append(row);
    menuItems.push(item);
  }
});

// --- Transport --------------------------------------------------------------

playBtn.addEventListener('click', () => {
  if (emulator.state === 'RUNNING') {
    emulator.reset();
    setStatus('Restarted');
    return;
  }
  setPower(true);     // boots a waiting cartridge if the switch was off
  emulator.start();   // no-op when it already started
  setStatus('');
  syncControls();
});

ejectBtn.addEventListener('click', async () => {
  const name = emulator.romName;
  emulator.eject();
  await clearROM();
  // The input keeps the old filename otherwise, so re-picking the same
  // cartridge would fire no change event.
  fileInput.value = '';
  markActive(null);
  setStatus(name ? `${name} removed` : 'Cartridge removed');
  syncControls();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && emulator.state === 'READY') {
    setPower(true);
    emulator.start();
    setStatus('');
    syncControls();
  }
});

// --- Drag and drop ----------------------------------------------------------
//
// Three things have to be right for a file dropped from the desktop to arrive,
// and getting any of them wrong looks identical from the outside: nothing
// happens at all.
//
// 1. Both dragenter and dragover must be cancelled. Cancelling dragover alone
//    is enough in some browsers and not others, and an uncancelled drag is
//    refused before `drop` is ever dispatched.
// 2. dropEffect has to be set. Left alone it can resolve to "none", which
//    shows the no-entry cursor and drops the file on the floor.
// 3. The drag has to survive crossing elements. Chrome fires dragleave with a
//    null relatedTarget when moving *within* the page, not only when leaving
//    it, so a naive check tears the target down mid-drag.

const screenWell = document.querySelector('#screen-well');

// Counting enters against leaves is what distinguishes crossing an element
// inside the page from actually leaving the window.
let dragDepth = 0;

function overScreen(e) {
  return screenWell.contains(e.target) || e.target === screenWell;
}

// A drag carrying files, rather than selected text or a link from another tab.
function carriesFile(e) {
  const dt = e.dataTransfer;
  if (!dt) return false;
  return Array.from(dt.types || []).includes('Files');
}

function showDrag(on, onScreen = false) {
  if (!on) dragDepth = 0;
  document.body.classList.toggle('dragging', on);
  screenWell.classList.toggle('is-target', on && onScreen);
}

window.addEventListener('dragenter', (e) => {
  if (!carriesFile(e)) return;
  e.preventDefault();
  dragDepth++;
  showDrag(true, overScreen(e));
});

window.addEventListener('dragover', (e) => {
  if (!carriesFile(e)) return;
  e.preventDefault();
  // Says "this page will take a copy of that file", which is also what makes
  // the cursor show the drop is allowed.
  e.dataTransfer.dropEffect = 'copy';
  showDrag(true, overScreen(e));
});

window.addEventListener('dragleave', (e) => {
  if (!carriesFile(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) showDrag(false);
});

window.addEventListener('drop', (e) => {
  e.preventDefault();
  showDrag(false);

  // A drag from another browser tab carries a URL, not a file. Saying so beats
  // the silence that a missing file used to produce.
  const file = e.dataTransfer && e.dataTransfer.files[0];
  if (!file) {
    setStatus('Drop a .nes file from your computer');
    return;
  }
  acceptROMFile(file);
});

// Dropping anywhere else on the desktop-facing window would otherwise make the
// browser navigate to the file, replacing the page with a download.
window.addEventListener('dragend', () => showDrag(false));

loadSavedROM().then((saved) => {
  if (!saved || emulator.state !== 'NO_ROM') return;
  emulator.loadROM(saved.bytes, saved.name);
  markActive(saved.name);
  setStatus(`${saved.name} still in the slot`);
  syncControls();
});

// --- Sign in ----------------------------------------------------------------

const signinBtn = document.querySelector('#signin-btn');
let signedIn = false;

signinBtn.addEventListener('click', () => {
  signedIn = !signedIn;
  signinBtn.querySelector('span').textContent = signedIn ? 'Karman Singh' : 'Sign in';
});

// --- Loop -------------------------------------------------------------------

if (import.meta.env.DEV) window.emulator = emulator;

let lastTime = performance.now();

function animate(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.1);
  lastTime = now;

  emulator.update(dt);
  emulator.draw();

  syncKeys();
  updateLegend();

  requestAnimationFrame(animate);
}

requestAnimationFrame(animate);
