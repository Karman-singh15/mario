# Cartridge shelf

Anything listed in `library.json` shows up on the page as a one-click cartridge,
alongside the file picker. Drop a `.nes` file in this folder and add an entry:

```json
[
  { "title": "Lan Master", "file": "lanmaster.nes", "note": "Puzzle, 2011" },
  { "title": "My Demo",    "file": "mydemo.nes" }
]
```

- `title` is what appears on the chip and on the cartridge label.
- `file` is the filename in this folder.
- `note` is optional and shows as a tooltip.

An empty array (the default) hides the shelf entirely and leaves the file
picker as the only way in.

The shelf lists what is **actually deployed**, not what the manifest claims.
Every entry is checked before it is drawn, so a listed game whose `.nes` never
made it into the build is quietly left off rather than offered as a button that
fails. This matters because the manifest is committed and the ROMs beside it
usually are not: without the check, a deployed site advertises cartridges it
does not have. If the shelf is empty in production but full locally, that is
what happened — the files never left your machine.

## What is safe to put here

Files in this folder get served to everyone who visits the site, so they need to
be things you are allowed to distribute:

- Homebrew released under a free licence (NESdev competition entries are a large
  source of these)
- Public-domain or author-declared-freeware ROMs
- Anything you built yourself

Commercially published cartridges are still under copyright. Owning the original
does not grant the right to serve the ROM to other people, so those belong on
the file-picker path instead, where the visitor supplies their own copy from
their own machine and nothing is ever uploaded.

## Note on git

The repository root `.gitignore` excludes `*.nes` so a ROM cannot be committed by
accident — which is also why the shelf is empty on a fresh deploy.

There is one exception, and taking it has to be deliberate: **`public/roms/homebrew/`**
is committable. Put a redistributable ROM there, list it in `library.json` with
the folder in the path, and it ships with the site:

```json
[
  { "title": "Lan Master", "file": "homebrew/lanmaster.nes", "note": "Puzzle" }
]
```

Anything dropped beside this README stays ignored, so a commercial cartridge
cannot be published by putting it in the wrong place.

Places to find games that are free to redistribute:

- [itch.io's NES tag](https://itch.io/games/tag-nes) — already linked from the
  page itself
- NESdev competition entries, most released under free licences
- Anything you wrote yourself
