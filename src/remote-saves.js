// The copy of a save that travels.
//
// Snapshots go to Supabase: the packed bytes into a private Storage bucket,
// and just enough about each one -- title, time, still -- into a table, so the
// rack can be drawn for a cartridge without downloading anything.
//
// There is no server of our own in this. Supabase is told to trust Clerk, and
// every request carries the player's Clerk session token; row-level security
// compares the token's subject with the row's owner. The browser never gets to
// claim who it is, which is what makes an anon key safe to ship.

import { unpack } from './save-state.js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const TABLE = 'save_states';
const BUCKET = 'saves';

const pathFor = (userId, romId, slot) => `${userId}/${romId}/${slot}.gz`;

export class RemoteSaves {
  constructor(auth) {
    this.auth = auth;
    this.client = null;
    this.configured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
    this.failed = false;
  }

  // Usable only when it is both configured and standing behind an account.
  get live() {
    return this.configured && !this.failed && this.auth.signedIn;
  }

  // Built once, on the first call that needs it, and kept. The client asks for
  // a fresh Clerk token per request, so it follows sign-out without rebuilding.
  async connect() {
    if (this.client || !this.configured) return this.client;

    try {
      const { createClient } = await import('@supabase/supabase-js');
      this.client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        accessToken: () => this.auth.token(),
        auth: { persistSession: false }
      });
    } catch (e) {
      console.error('[sync] Could not reach the save server:', e);
      this.failed = true;
    }
    return this.client;
  }

  // What this account has for one cartridge, as a { slot: meta } map. Metadata
  // only -- the snapshots themselves are fetched one at a time, when wanted.
  async list(romId) {
    if (!this.live) return {};
    const db = await this.connect();
    if (!db) return {};

    const { data, error } = await db
      .from(TABLE)
      .select('slot, title, saved_at, thumb, bytes')
      .eq('user_id', this.auth.userId)
      .eq('rom_id', romId);

    if (error) {
      console.warn('[sync] Could not list saves:', error.message);
      return {};
    }

    const out = {};
    for (const row of data || []) {
      out[row.slot] = {
        slot: row.slot,
        title: row.title,
        thumb: row.thumb,
        bytes: row.bytes,
        savedAt: new Date(row.saved_at).getTime(),
        remote: true
      };
    }
    return out;
  }

  // The snapshot itself, still packed, ready to be cached as it arrived.
  async fetch(romId, slot) {
    if (!this.live) return null;
    const db = await this.connect();
    if (!db) return null;

    const { data, error } = await db.storage
      .from(BUCKET)
      .download(pathFor(this.auth.userId, romId, slot));

    if (error) {
      console.warn('[sync] Could not fetch a save:', error.message);
      return null;
    }

    const bytes = new Uint8Array(await data.arrayBuffer());
    // Anything that travelled came out of pack(), so it is gzip by definition.
    return { format: 'gzip', data: bytes };
  }

  // Bytes first, then the row that advertises them. In that order a failure
  // halfway leaves an object nothing points at -- invisible, and overwritten
  // by the next upload -- rather than a row promising a snapshot that is not
  // there for the device that comes looking.
  async put(romId, slot, record) {
    if (!this.live) return false;
    const db = await this.connect();
    if (!db) return false;

    const userId = this.auth.userId;
    const blob = new Blob([record.data], { type: 'application/gzip' });

    const upload = await db.storage
      .from(BUCKET)
      .upload(pathFor(userId, romId, slot), blob, {
        contentType: 'application/gzip',
        upsert: true
      });

    if (upload.error) {
      console.warn('[sync] Could not upload a save:', upload.error.message);
      return false;
    }

    const { error } = await db.from(TABLE).upsert({
      user_id: userId,
      rom_id: romId,
      slot,
      title: record.title,
      thumb: record.thumb,
      bytes: blob.size,
      saved_at: new Date(record.savedAt).toISOString(),
      updated_at: new Date().toISOString()
    });

    if (error) {
      console.warn('[sync] Could not record a save:', error.message);
      return false;
    }
    return true;
  }


}

// Re-exported so callers can turn a downloaded record into a live state
// without reaching past this module for the packing rules.
export { unpack };
