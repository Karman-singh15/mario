// The pre-loaded shelf. Games are read from a manifest at runtime rather than
// compiled in, so cartridges can be added or removed by editing one JSON file
// and dropping a .nes beside it. No manifest, or an empty one, means no shelf.

const MANIFEST = '/roms/library.json';

export async function loadLibrary() {
  try {
    const res = await fetch(MANIFEST);
    if (!res.ok) return [];

    const list = await res.json();
    if (!Array.isArray(list)) return [];

    return list.filter(
      (e) => e && typeof e.title === 'string' && typeof e.file === 'string'
    );
  } catch (e) {
    // A missing or malformed manifest is not an error worth breaking the page
    // over; the file picker still works on its own.
    console.warn('No cartridge shelf loaded:', e);
    return [];
  }
}

export async function fetchCartridge(file) {
  const res = await fetch(`/roms/${encodeURIComponent(file)}`);
  if (!res.ok) throw new Error(`${file} returned ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
