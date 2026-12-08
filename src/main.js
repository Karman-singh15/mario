if (import.meta.env.DEV) {
  import("react-grab");
}

import './style.css';
import '@phosphor-icons/web/regular';

import { Emulator } from './emulator.js';
import { keyLabel, RESERVED } from './controls.js';
import {
  saveROM, loadSavedROM, clearROM, addToShelf, listShelf
} from './rom-store.js';
import { loadLibrary, fetchCartridge } from './library.js';
import {
  AUTO_SLOT, MANUAL_SLOTS, putState, getState, getPackedState, listStates,
  cacheRemoteState, backupState, getBackupState, markSynced, romFingerprint
} from './save-state.js';
import { Auth } from './auth.js';
import { RemoteSaves } from './remote-saves.js';

// --- The console ------------------------------------------------------------

const emulator = new Emulator();

// Built before anything that renders, since the save rack asks it who is here,
// and the sync layer asks it for a token on every request.
const auth = new Auth();
const remote = new RemoteSaves(auth);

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
const LEGEND_KEYS = [['up', 'down', 'left', 'right'], ['a'], ['b'], ['start'], ['select']];

function updateLegend() {
  const keys = emulator.controls.keys;
  legendRows.forEach((row, i) => {
    const live = LEGEND_KEYS[i].some((k) => keys[k]);
    row.classList.toggle('is-live', live);
  });
}

// --- Rebinding keys ---------------------------------------------------------
//
// Each key in the legend is a button: click it, press the new key. The next
// keydown is caught before anything else sees it, so it is not also played.

const controls = emulator.controls;
const bindEls = [...document.querySelectorAll('[data-bind]')];
const keysReset = document.querySelector('#keys-reset');
let listening = null;

function renderBindings() {
  for (const el of bindEls) {
    const label = keyLabel(controls.bindings[el.dataset.bind][0]);
    el.textContent = el === listening ? 'Press a key' : label;
    el.classList.toggle('is-listening', el === listening);
    el.setAttribute('aria-label', `${el.dataset.name}: ${label}. Click to change`);
  }
  keysReset.hidden = !controls.customised;
}

function stopListening() {
  if (!listening) return;
  listening.blur();   // a focused button would re-open on the next Space
  listening = null;
  renderBindings();
}

for (const el of bindEls) {
  el.addEventListener('click', () => {
    listening = listening === el ? null : el;
    renderBindings();
  });
}

window.addEventListener('keydown', (e) => {
  if (!listening) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const key = e.key.toLowerCase();
  if (key === 'escape') return stopListening();
  if (RESERVED.has(key)) return setStatus(`${keyLabel(key)} is kept for the page`);
  controls.rebind(listening.dataset.bind, key);
  setStatus(`${listening.dataset.name} is now ${keyLabel(key)}`);
  stopListening();
}, true);

// Clicking anywhere else gives up on the rebind.
document.addEventListener('pointerdown', (e) => {
  if (listening && !e.target.closest('[data-bind]')) stopListening();
});

keysReset.addEventListener('click', () => {
  controls.reset();
  setStatus('Keys reset');
  stopListening();
  renderBindings();
});

renderBindings();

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
  renderSlots();
}

// --- Save slots -------------------------------------------------------------
//
// Four snapshots per cartridge: three the visitor writes, and one the console
// keeps on its own so closing the tab mid-level is not the end of the run.
//
// All four belong to a Clerk account rather than to a browser, which is what
// lets them follow the player to another device. The device's own copy is
// always written and read first -- saving must never wait on a network -- and
// the server is reconciled behind it.

const savesList = document.querySelector('#saves-list');
const savesLock = document.querySelector('#saves-lock');
const savesLockNote = document.querySelector('#saves-lock-note');
const savesHint = document.querySelector('#saves-hint');

const SLOTS = [
  { slot: AUTO_SLOT, label: 'Auto', manual: false },
  ...MANUAL_SLOTS.map((n) => ({ slot: n, label: `Slot ${n}`, manual: true }))
];

const AUTOSAVE_EVERY = 30000;
const QUICK_SLOT = MANUAL_SLOTS[0];

// The rack as merged from both sides: slot -> metadata, never snapshots.
let saved = {};
let backups = {};
const slotRows = new Map();

const labelFor = (slot) => SLOTS.find((s) => s.slot === slot).label;

// Snapshots are worth dating but not to the minute-of-the-hour; how long ago
// is what tells you whether this is the run you were in the middle of.
function ago(ms) {
  const mins = Math.floor((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

// Slots with an upload actually in flight. Being owed to the server and being
// on the way to it are different states now that the autosave defers, and a
// row that says "saving" for thirty quiet seconds is just wrong.
const pushing = new Set();

// Where a slot's newest copy is, said plainly. With no sync configured there
// is only one place it could be, so the row says nothing at all.
function whereabouts(meta) {
  if (!remote.configured) return '';
  if (meta.origin === 'remote') return 'another device';
  if (pushing.has(meta.slot)) return 'saving';
  if (meta.pending) return 'this device';
  return 'synced';
}

function buildSlots() {
  for (const { slot, label, manual } of SLOTS) {
    const row = document.createElement('li');
    row.className = 'slot';

    const thumb = document.createElement('span');
    thumb.className = 'slot__thumb';

    const meta = document.createElement('span');
    meta.className = 'slot__meta';

    // The name line carries the slot's whereabouts, where there is room for
    // it; the time sits underneath on its own, so neither has to wrap.
    const line = document.createElement('span');
    line.className = 'slot__line';
    const name = document.createElement('strong');
    name.textContent = label;
    const sync = document.createElement('span');
    sync.className = 'slot__sync';
    line.append(name, sync);

    const when = document.createElement('span');
    when.className = 'slot__when';
    meta.append(line, when);

    const actions = document.createElement('span');
    actions.className = 'slot__actions';

    // Appears only for a slot whose local copy was displaced by a newer one
    // from elsewhere. Sync should never be able to cost someone a run.
    const backupBtn = document.createElement('button');
    backupBtn.type = 'button';
    backupBtn.className = 'slot__act slot__act--icon';
    backupBtn.innerHTML =
      '<i class="ph ph-clock-counter-clockwise" aria-hidden="true"></i>';
    backupBtn.title = 'Load the copy this device had before it was replaced';
    backupBtn.setAttribute('aria-label', `Load the copy ${label} replaced`);
    backupBtn.hidden = true;
    backupBtn.addEventListener('click', () => loadBackup(slot));
    actions.append(backupBtn);

    // The auto slot writes itself; offering a Save button there would only
    // invite overwriting the one snapshot the console is keeping for you.
    let saveBtn = null;
    if (manual) {
      saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'slot__act';
      saveBtn.textContent = 'Save';
      saveBtn.addEventListener('click', () => saveToSlot(slot));
      actions.append(saveBtn);
    }

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'slot__act';
    loadBtn.textContent = 'Load';
    loadBtn.addEventListener('click', () => loadFromSlot(slot));
    actions.append(loadBtn);

    row.append(thumb, meta, actions);
    savesList.append(row);
    slotRows.set(slot, { row, thumb, when, sync, saveBtn, loadBtn, backupBtn });
  }
}

function renderSlots() {
  if (!slotRows.size) return;   // syncControls can run before the rack is built

  // Nothing to show on the rack until it belongs to someone.
  const open = auth.signedIn;
  savesList.hidden = !open;
  savesLock.hidden = open;
  savesHint.hidden = !open;
  if (!open) return;

  const canSave = emulator.canSnapshot();

  for (const { slot } of SLOTS) {
    const ui = slotRows.get(slot);
    const rec = saved[slot];

    ui.row.classList.toggle('is-filled', !!rec);
    ui.when.textContent = rec ? ago(rec.savedAt) : 'Empty';
    ui.sync.textContent = rec ? whereabouts(rec) : '';
    ui.sync.classList.toggle('is-elsewhere', !!rec && rec.origin === 'remote');
    ui.thumb.style.backgroundImage =
      rec && rec.thumb ? `url(${rec.thumb})` : '';

    if (ui.saveBtn) ui.saveBtn.disabled = !canSave;
    ui.loadBtn.disabled = !rec;
    ui.backupBtn.hidden = !backups[slot];
  }
}

// --- Merging the two sides --------------------------------------------------

// Newest wins the slot. What the newest copy is, and where it happens to live,
// are separate questions: a slot can be filled from here and stale, or filled
// from elsewhere and not downloaded yet. Only `origin` says which.
function merge(local, fromServer) {
  const out = {};

  for (const slot of new Set([...Object.keys(local), ...Object.keys(fromServer)])) {
    const here = local[slot];
    const there = fromServer[slot];

    if (here && there) {
      out[slot] = there.savedAt > here.savedAt
        ? { ...there, origin: 'remote' }
        : { ...here, origin: 'local', pending: here.savedAt > there.savedAt };
    } else if (here) {
      out[slot] = { ...here, origin: 'local', pending: true };
    } else {
      out[slot] = { ...there, origin: 'remote' };
    }
  }
  return out;
}

// Called whenever the cartridge or the account changes: clear the old rack
// straight away, fill it from the device, then reconcile with the server.
async function refreshSlots() {
  saved = {};
  backups = {};
  renderSlots();
  if (!emulator.romId || !auth.signedIn) return;

  const romId = emulator.romId;
  const owner = auth.userId;

  // A second cartridge, or a different account, can arrive while any of this
  // is in flight; either makes the answer stale.
  const stale = () => emulator.romId !== romId || auth.userId !== owner;

  const local = await listStates(owner, romId);
  if (stale()) return;

  saved = merge(local.slots, {});
  backups = local.backups;
  renderSlots();
  if (saved[AUTO_SLOT]) setStatus('Progress from an earlier run is on the rack');

  if (!remote.live) return;

  const fromServer = await remote.list(romId);
  if (stale()) return;

  saved = merge(local.slots, fromServer);
  renderSlots();

  // Anything this device holds that the server has not got, or has an older
  // copy of, is owed to it.
  for (const [slot, meta] of Object.entries(saved)) {
    if (meta.origin === 'local' && meta.pending) push(owner, romId, slot);
  }

  // A slot the server won on had a copy here first. Keep it.
  for (const [slot, meta] of Object.entries(saved)) {
    if (meta.origin === 'remote' && local.slots[slot]) {
      if (await backupState(owner, romId, slot)) {
        backups[slot] = local.slots[slot];
      }
    }
  }
  if (!stale()) renderSlots();
}

// Hand one snapshot to the server, packed exactly as it was stored.
async function push(owner, romId, slot) {
  if (!remote.live) return;

  const record = await getPackedState(owner, romId, slot);
  if (!record) return;

  pushing.add(slot);
  renderSlots();

  try {
    if (await remote.put(romId, slot, record)) {
      await markSynced(owner, romId, slot);
      if (saved[slot] && auth.userId === owner && emulator.romId === romId) {
        saved[slot] = { ...saved[slot], pending: false };
      }
    }
  } finally {
    // A failed upload leaves the slot marked owed, which is what gets it
    // retried on the next refresh or when the browser comes back online.
    pushing.delete(slot);
    renderSlots();
  }
}

// --- Saving and loading -----------------------------------------------------

// `quiet` is for the saves the console makes on its own, which should not
// narrate themselves. `sync` decides whether this particular save is also owed
// to the server now, or merely written down as owed -- see the heartbeat below.
async function saveToSlot(slot, { quiet = false, sync = true } = {}) {
  // The one place a save can be turned away for want of an account. Asking
  // here rather than hiding the control means the offer is made at the moment
  // it is wanted, with the run still on screen behind it.
  if (!auth.signedIn) {
    if (!quiet) {
      setStatus('Sign in to keep your progress');
      auth.signIn();
    }
    return;
  }

  const snapshot = emulator.saveState();
  if (!snapshot) {
    if (!quiet) setStatus('Start the game before saving');
    return;
  }

  const owner = auth.userId;
  const romId = emulator.romId;

  // The device first, always. A save that waited on a network would be a save
  // that can fail, and the player has already moved on by then.
  const meta = await putState(owner, romId, slot, {
    title: emulator.romName,
    state: snapshot.state,
    thumb: snapshot.thumb
  });
  if (!meta) {
    if (!quiet) setStatus('Could not write that save');
    return;
  }

  saved[slot] = { ...meta, origin: 'local', pending: true };
  renderSlots();
  if (!quiet) setStatus(`Saved to ${labelFor(slot)}`);

  if (sync) await push(owner, romId, slot);
}

async function loadFromSlot(slot) {
  if (!auth.signedIn) {
    setStatus('Sign in to reach your saves');
    auth.signIn();
    return;
  }

  // The rack holds metadata only -- labels and stills -- so the snapshot
  // itself is fetched and unpacked here, at the one moment it is wanted.
  const meta = saved[slot];
  if (!meta) {
    setStatus(`${labelFor(slot)} is empty`);
    return;
  }

  const owner = auth.userId;
  const romId = emulator.romId;

  // A slot won by another device has nothing behind it here yet. Fetching it
  // once and caching it means the second load is as quick as any other.
  if (meta.origin === 'remote') {
    setStatus(`Fetching ${labelFor(slot)}`);
    const packed = await remote.fetch(romId, slot);
    if (!packed) {
      setStatus('Could not reach that save');
      return;
    }
    await backupState(owner, romId, slot);
    await cacheRemoteState(owner, romId, slot, {
      title: meta.title, thumb: meta.thumb, savedAt: meta.savedAt, ...packed
    });
    saved[slot] = { ...meta, origin: 'local', pending: false };
  }

  const rec = await getState(owner, romId, slot);
  if (!rec || !rec.state) {
    setStatus('That save would not load');
    return;
  }

  resumeFrom(rec.state, labelFor(slot));
}

// The copy this device held before something newer took the slot.
async function loadBackup(slot) {
  const rec = await getBackupState(auth.userId, emulator.romId, slot);
  if (!rec || !rec.state) {
    setStatus('Nothing to go back to');
    return;
  }
  resumeFrom(rec.state, `the replaced ${labelFor(slot)}`);
}

function resumeFrom(state, what) {
  // Restoring counts as the gesture that starts the console, so a snapshot
  // can be loaded straight into a machine that was only ever switched on.
  setPower(true);
  emulator.start();

  setStatus(
    emulator.loadState(state) ? `Resumed from ${what}` : 'That save would not load'
  );
  syncControls();
}

buildSlots();

// The autosave only has to be recent, not continuous; a snapshot costs about
// ten milliseconds, so a slow heartbeat stays invisible inside a frame.
//
// It stays on the device. Uploading every thirty seconds would mean a hundred
// kilobytes a minute per player for a snapshot almost none of them will ever
// load -- the autosave exists for the tab that gets closed, and that moment
// announces itself. So the heartbeat only writes down that a save is owed;
// leaving the tab and pulling the cartridge are what settle it.
setInterval(() => {
  if (auth.signedIn && emulator.canSnapshot()) {
    saveToSlot(AUTO_SLOT, { quiet: true, sync: false });
  }
}, AUTOSAVE_EVERY);

// Leaving the tab is the moment progress is most likely to be lost, and the
// last point where a write still reliably goes through -- so this one goes to
// the server, carrying whatever the heartbeat had only written down.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && auth.signedIn && emulator.canSnapshot()) {
    saveToSlot(AUTO_SLOT, { quiet: true });
  }
});

// Coming back online is the other moment worth retrying: whatever the device
// saved while it was cut off is still marked owed.
window.addEventListener('online', () => {
  if (auth.signedIn && emulator.romId) refreshSlots();
});

window.addEventListener('keydown', (e) => {
  if (e.key !== 'F5' && e.key !== 'F8') return;
  if (emulator.state === 'NO_ROM') return;
  e.preventDefault();   // F5 would otherwise reload the page mid-game
  if (e.key === 'F5') saveToSlot(QUICK_SLOT);
  else loadFromSlot(QUICK_SLOT);
});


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
    // Signed in, a dropped cartridge also stocks this account's shelf.
    if (auth.signedIn) {
      await addToShelf(auth.userId, romFingerprint(bytes), name, bytes);
      await renderShelf();
    }
    markActive(name);
    setStatus(`${name} inserted`);
    setPower(true);
    emulator.start();
    refreshSlots();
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
const shelfSignin = document.querySelector('#shelf-signin');
const shelfEmptyText = document.querySelector('#shelf-empty-text');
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
    // The account's own games are already in hand; the site's are fetched.
    const bytes = game.bytes || await fetchCartridge(game.file);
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
    refreshSlots();
  } catch (err) {
    console.error('Shelf load failed:', err);
    setStatus('Could not load that game');
  } finally {
    for (const i of menuItems) i.disabled = false;
    syncControls();
  }
}

// The site's games are looked up once; the signed-in account's are re-read
// whenever the account changes or it stocks something new.
const siteGames = loadLibrary();

async function renderShelf() {
  const owner = auth.userId;
  const games = [...await siteGames, ...(owner ? await listShelf(owner) : [])];
  if (auth.userId !== owner) return;   // signed out or switched mid-read

  shelfList.replaceChildren();
  menuItems.length = 0;
  shelfEmpty.hidden = games.length > 0;
  shelfSignin.hidden = auth.signedIn;
  shelfEmptyText.textContent = auth.signedIn
    ? 'Drop your .nes files onto this page to stock up.'
    : 'and drop your .nes files to stock up.';

  for (const game of games) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'menu__item';
    item.dataset.title = game.title;
    item.setAttribute('aria-pressed', String(game.title === emulator.romName));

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
}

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
  // Pulling the cartridge should not cost the visitor the run they were in;
  // the autosave is written before the machine goes away.
  if (auth.signedIn && emulator.canSnapshot()) {
    await saveToSlot(AUTO_SLOT, { quiet: true });
  }
  emulator.eject();
  await clearROM();
  // The input keeps the old filename otherwise, so re-picking the same
  // cartridge would fire no change event.
  fileInput.value = '';
  markActive(null);
  refreshSlots();
  setStatus(name ? `${name} removed` : 'Cartridge removed');
  syncControls();
});

window.addEventListener('keydown', (e) => {
  if (controls.byKey.get(e.key.toLowerCase()) === 'start' && emulator.state === 'READY') {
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
  refreshSlots();
});

// --- Sign in ----------------------------------------------------------------

const signinBtn = document.querySelector('#signin-btn');
const accountUser = document.querySelector('#account-user');
const savesSigninBtn = document.querySelector('#saves-signin');

signinBtn.addEventListener('click', () => auth.signIn());
savesSigninBtn.addEventListener('click', () => auth.signIn());
shelfSignin.addEventListener('click', () => auth.signIn());

// The topbar holds one of two things: an invitation, or Clerk's own account
// menu. Never both, and never an invitation that cannot be accepted.
function renderAccount() {
  const open = auth.signedIn;

  signinBtn.hidden = open;
  accountUser.hidden = !open;

  if (open) {
    auth.mountUserButton(accountUser);
  } else {
    auth.unmountUserButton(accountUser);
  }

  // A page served without a Clerk key can still play; it just has nowhere to
  // put a save, and says so instead of opening a modal that will not come.
  const unavailable = !auth.configured || auth.failed;
  signinBtn.disabled = unavailable;
  savesSigninBtn.disabled = unavailable;
  shelfSignin.disabled = unavailable;
  // The offer has to match what this copy of the site can actually do: with
  // no sync configured, progress is real but it stays on this device.
  if (unavailable) {
    savesLockNote.textContent =
      'Saving needs an account, and the sign-in service is not configured ' +
      'on this copy of the site.';
  } else if (!remote.configured) {
    savesLockNote.textContent =
      'Progress is kept with your account, so it is still here on your next ' +
      'visit to this browser.';
  }
}

// Signing in, signing out, or switching accounts all land here: the rack is
// emptied and refilled from whoever is holding it now.
auth.onChange(() => {
  renderAccount();
  refreshSlots();
  renderShelf();
  if (auth.signedIn) setStatus(`Signed in as ${auth.displayName}`);
});

renderAccount();
renderShelf();
auth.load();

// --- Loop -------------------------------------------------------------------

if (import.meta.env.DEV) {
  window.emulator = emulator;
  // The save rack is otherwise unreachable from a console, and most of what
  // can go wrong with it -- merges, displaced copies, what is still owed to
  // the server -- is invisible from the outside.
  window.saves = {
    auth, remote, merge, refreshSlots, saveToSlot, loadFromSlot, loadBackup,
    rack: () => ({ saved, backups })
  };
}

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
