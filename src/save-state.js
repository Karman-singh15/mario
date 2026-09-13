// Save states: a snapshot of the entire console -- CPU, PPU, APU and whatever
// the cartridge was holding in its own memory. Games like Super Mario Bros.
// shipped without a battery, so the machine itself is the only place progress
// ever lived; freezing the machine is how you keep it.
//
// This module is the copy on the device. It is written first and read first,
// so saving and loading never wait on a network, and it is filed under the
// Clerk account that wrote it so two people sharing a laptop never land in
// each other's runs. The copy that travels lives in remote-saves.js.

const DB_NAME = 'gameboy-save-states';
const STORE = 'states';

// One autosave the console writes on its own, plus three the visitor drives.
export const AUTO_SLOT = 'auto';
export const MANUAL_SLOTS = ['1', '2', '3'];

// --- Packing ----------------------------------------------------------------

// A snapshot serialises to about a megabyte of JSON, nearly all of it small
// integers, which gzip takes down roughly tenfold for a few milliseconds of
// work. Worth it on the device and unavoidable once these travel: a save has
// to be cheap enough to send without the player noticing it went.
export const GZIP = 'gzip';
export const RAW = 'raw';

export async function pack(state) {
  // Safari only grew CompressionStream recently; an uncompressed snapshot is
  // still a working snapshot, and the format travels with the record.
  if (typeof CompressionStream === 'undefined') {
    return { format: RAW, data: state };
  }

  const json = new TextEncoder().encode(JSON.stringify(state));
  const packed = new Blob([json]).stream()
    .pipeThrough(new CompressionStream(GZIP));
  const bytes = new Uint8Array(await new Response(packed).arrayBuffer());
  return { format: GZIP, data: bytes };
}

export async function unpack({ format, data }) {
  if (format !== GZIP) return data;

  const plain = new Blob([data]).stream()
    .pipeThrough(new DecompressionStream(GZIP));
  return JSON.parse(await new Response(plain).text());
}

// What the rest of the page sees: a record whose `state` is ready to hand to
// the emulator, with the packing left behind in here.
async function inflate(record) {
  if (!record) return null;
  const { format, data, ...rest } = record;
  return { ...rest, state: await unpack(record) };
}

// --- The store --------------------------------------------------------------

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Snapshots are keyed by what the cartridge *is*, not what it was called, so
// the same game keeps its slots whether it came off the shelf, arrived from
// another device, or was a file the visitor picked and renamed.
export function romFingerprint(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return `${bytes.length.toString(36)}-${(h >>> 0).toString(36)}`;
}

// owner is the Clerk user id. It leads the key so one account's snapshots sit
// together in the store, listable -- or droppable -- as a set. A slot's
// displaced copy is parked one key along from it, under ':prev'.
const keyFor = (owner, romId, slot) => `${owner}:${romId}:${slot}`;
const backupKeyFor = (owner, romId, slot) => `${keyFor(owner, romId, slot)}:prev`;

// --- Reading and writing ----------------------------------------------------

// `pending` marks a snapshot the server has not acknowledged yet, so the sync
// pass knows what it still owes without diffing the whole rack.
export async function putState(owner, romId, slot, snapshot) {
  if (!owner) return null;
  const { title, state, thumb, savedAt = Date.now(), pending = true } = snapshot;

  try {
    const { format, data } = await pack(state);
    return await writeRecord(owner, romId, slot, {
      title, thumb, savedAt, pending, format, data
    });
  } catch (e) {
    console.warn('Could not write save state:', e);
    return null;
  }
}

// The same write, for a snapshot that arrived already packed from the server.
// Repacking it would cost a megabyte of work to arrive at the same bytes.
export async function cacheRemoteState(owner, romId, slot, record) {
  if (!owner) return null;
  try {
    return await writeRecord(owner, romId, slot, { ...record, pending: false });
  } catch (e) {
    console.warn('Could not cache remote save state:', e);
    return null;
  }
}

async function writeRecord(owner, romId, slot, body) {
  const record = { owner, romId, slot, ...body };
  const db = await openDB();
  await tx(db, 'readwrite', (s) => s.put(record, keyFor(owner, romId, slot)));
  db.close();

  // Only the metadata goes back: the caller is redrawing a list row, not
  // reloading the machine it just snapshotted.
  const { format, data, ...meta } = record;
  return { ...meta, bytes: data && data.byteLength ? data.byteLength : null };
}

export async function getState(owner, romId, slot) {
  if (!owner) return null;
  try {
    const db = await openDB();
    const rec = await tx(db, 'readonly', (s) => s.get(keyFor(owner, romId, slot)));
    db.close();
    return inflate(rec);
  } catch (e) {
    console.warn('Could not read save state:', e);
    return null;
  }
}

// The packed record as stored, for handing to the uploader unchanged.
export async function getPackedState(owner, romId, slot) {
  if (!owner) return null;
  try {
    const db = await openDB();
    const rec = await tx(db, 'readonly', (s) => s.get(keyFor(owner, romId, slot)));
    db.close();
    return rec || null;
  } catch (e) {
    console.warn('Could not read save state:', e);
    return null;
  }
}

// Every slot one account holds for one cartridge. Keys share a prefix, so one
// bounded range covers the lot -- displaced copies included -- without an
// index.
//
// Snapshots come back still packed: this feeds the rack, which only needs the
// label and the still, and unpacking four of them to draw a list would be
// megabytes of work for something nobody asked to load yet.
export async function listStates(owner, romId) {
  const empty = { slots: {}, backups: {} };
  if (!owner) return empty;

  try {
    const db = await openDB();
    const prefix = `${owner}:${romId}:`;
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`);
    const rows = await tx(db, 'readonly', (s) => s.getAll(range));
    db.close();

    const out = { slots: {}, backups: {} };
    for (const rec of rows || []) {
      const { format, data, ...meta } = rec;
      const bucket = rec.isBackup ? out.backups : out.slots;
      bucket[rec.slot] = {
        ...meta,
        bytes: data && data.byteLength ? data.byteLength : null
      };
    }
    return out;
  } catch (e) {
    console.warn('Could not list save states:', e);
    return empty;
  }
}

// --- Displaced copies -------------------------------------------------------

// When a newer snapshot from another device takes a slot over, the copy it
// replaces is set aside rather than dropped. Sync is not supposed to be able
// to cost someone a run: the newer save wins the slot, the older one stays
// one click away.
export async function backupState(owner, romId, slot) {
  if (!owner) return false;
  try {
    const db = await openDB();
    const existing = await tx(db, 'readonly', (s) => s.get(keyFor(owner, romId, slot)));
    if (!existing) {
      db.close();
      return false;
    }
    await tx(db, 'readwrite', (s) =>
      s.put({ ...existing, isBackup: true }, backupKeyFor(owner, romId, slot))
    );
    db.close();
    return true;
  } catch (e) {
    console.warn('Could not set aside the displaced save:', e);
    return false;
  }
}

export async function getBackupState(owner, romId, slot) {
  if (!owner) return null;
  try {
    const db = await openDB();
    const rec = await tx(db, 'readonly', (s) => s.get(backupKeyFor(owner, romId, slot)));
    db.close();
    return inflate(rec);
  } catch (e) {
    console.warn('Could not read the displaced save:', e);
    return null;
  }
}

// The server has it now. Flipping the flag rather than rewriting the record
// keeps a megabyte of packed bytes from making a second trip through
// structured clone for the sake of one boolean.
export async function markSynced(owner, romId, slot) {
  if (!owner) return;
  try {
    const db = await openDB();
    const key = keyFor(owner, romId, slot);
    const rec = await tx(db, 'readonly', (s) => s.get(key));
    if (rec && rec.pending) {
      await tx(db, 'readwrite', (s) => s.put({ ...rec, pending: false }, key));
    }
    db.close();
  } catch (e) {
    console.warn('Could not mark a save as synced:', e);
  }
}
