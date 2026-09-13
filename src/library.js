// The pre-loaded shelf. Games are read from a manifest at runtime rather than
// compiled in, so cartridges can be added or removed by editing one JSON file
// and dropping a .nes beside it. No manifest, or an empty one, means no shelf.
//
// The manifest is committed but the ROMs beside it are not -- the repository
// ignores *.nes so a copyrighted cartridge cannot be published by accident --
// so a deployed site can easily be advertising games it does not have. The
// shelf therefore lists what is actually there, not what the manifest claims.

const MANIFEST = '/roms/library.json';

// encodeURIComponent escapes characters that are perfectly legal inside a path
// segment -- a comma becomes %2C -- and static servers that match on the raw
// path then miss the file and hand back the page instead. Escape only what
// genuinely cannot sit in a path: the query and fragment marks.
const encodeFilename = (name) =>
  encodeURI(name).replace(/[?#]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);

const urlFor = (file) => `/roms/${encodeFilename(file)}`;

// 'NES\x1a' -- the four bytes every iNES file opens with.
const MAGIC = [0x4e, 0x45, 0x53, 0x1a];

const isROM = (bytes) => bytes && MAGIC.every((b, i) => bytes[i] === b);

// Whether a listed cartridge is really there.
//
// Headers cannot answer this. A static host serving a single-page app returns
// the page itself for a missing file, at status 200, and the dev server hands
// back text/html for a HEAD on a .nes simply because it has no MIME type for
// the extension -- which would strike a cartridge that does exist off the
// shelf. The bytes are the only thing that actually knows.
//
// Asking for the first four and hanging up costs about a packet per game: the
// Range header does it on hosts that honour it, and aborting the stream after
// the first chunk covers the ones that do not.
async function isStocked(file) {
  const stop = new AbortController();

  try {
    const res = await fetch(urlFor(file), {
      headers: { Range: `bytes=0-${MAGIC.length - 1}` },
      signal: stop.signal
    });
    if (!res.ok && res.status !== 206) return false;
    if (!res.body) return isROM(new Uint8Array(await res.arrayBuffer()));

    const reader = res.body.getReader();
    const head = [];
    while (head.length < MAGIC.length) {
      const { value, done } = await reader.read();
      if (done) break;
      head.push(...value);
    }
    stop.abort();   // the rest of the file is of no interest

    return isROM(head);
  } catch (e) {
    return false;
  }
}

export async function loadLibrary() {
  try {
    const res = await fetch(MANIFEST);
    if (!res.ok) return [];

    const list = await res.json();
    if (!Array.isArray(list)) return [];

    const entries = list.filter(
      (e) => e && typeof e.title === 'string' && typeof e.file === 'string'
    );

    const stocked = await Promise.all(entries.map((e) => isStocked(e.file)));
    const shelf = entries.filter((_, i) => stocked[i]);

    // Worth saying out loud to whoever runs the site: a listed game with no
    // file is a deploy that did not carry what the manifest promised.
    if (import.meta.env.DEV && shelf.length < entries.length) {
      const missing = entries.filter((_, i) => !stocked[i]).map((e) => e.file);
      console.warn('[shelf] Listed but not on disk:', missing.join(', '));
    }

    return shelf;
  } catch (e) {
    // A missing or malformed manifest is not an error worth breaking the page
    // over; the file picker still works on its own.
    console.warn('No cartridge shelf loaded:', e);
    return [];
  }
}

export async function fetchCartridge(file) {
  const res = await fetch(urlFor(file));
  if (!res.ok) throw new Error(`${file} returned ${res.status}`);

  const bytes = new Uint8Array(await res.arrayBuffer());

  // Checking here too means a page served in a ROM's place is named as the
  // missing file it is, rather than reaching the emulator full of markup.
  if (!isROM(bytes)) throw new Error(`${file} is not on the shelf`);

  return bytes;
}
