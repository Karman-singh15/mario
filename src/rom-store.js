// Persists the last-loaded cartridge in IndexedDB so the visitor only has to
// pick their ROM file once. Nothing here is ever committed to the repo --
// the bytes live in the visitor's own browser.

const DB_NAME = 'gameboy-rom-store';
const STORE = 'roms';
const KEY = 'current';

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

export async function saveROM(name, bytes) {
  try {
    const db = await openDB();
    await tx(db, 'readwrite', (s) => s.put({ name, bytes }, KEY));
    db.close();
  } catch (e) {
    console.warn('Could not persist ROM:', e);
  }
}

export async function loadSavedROM() {
  try {
    const db = await openDB();
    const rec = await tx(db, 'readonly', (s) => s.get(KEY));
    db.close();
    if (!rec) return null;
    return { name: rec.name, bytes: new Uint8Array(rec.bytes) };
  } catch (e) {
    console.warn('Could not read saved ROM:', e);
    return null;
  }
}

export async function clearROM() {
  try {
    const db = await openDB();
    await tx(db, 'readwrite', (s) => s.delete(KEY));
    db.close();
  } catch (e) {
    console.warn('Could not clear ROM:', e);
  }
}

// --- Each account's own shelf -----------------------------------------------
//
// Cartridges a signed-in visitor has dropped in, kept in this browser under
// their account so they are on offer next visit. Keyed `shelf:<user>:<romId>`:
// the same file dropped twice lands on the same key, and one account's games
// are a single key range. Nothing here leaves the device.

const shelfRange = (userId) =>
  IDBKeyRange.bound(`shelf:${userId}:`, `shelf:${userId}:￿`);

export async function addToShelf(userId, romId, name, bytes) {
  try {
    const db = await openDB();
    await tx(db, 'readwrite', (s) =>
      s.put({ name, bytes, addedAt: Date.now() }, `shelf:${userId}:${romId}`)
    );
    db.close();
  } catch (e) {
    console.warn('Could not add to shelf:', e);
  }
}

export async function listShelf(userId) {
  try {
    const db = await openDB();
    const recs = await tx(db, 'readonly', (s) => s.getAll(shelfRange(userId)));
    db.close();
    return recs
      .sort((a, b) => a.addedAt - b.addedAt)
      .map((r) => ({ title: r.name, bytes: new Uint8Array(r.bytes) }));
  } catch (e) {
    console.warn('Could not read shelf:', e);
    return [];
  }
}
