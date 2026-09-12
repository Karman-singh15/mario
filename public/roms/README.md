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
accident. If you deliberately want to ship redistributable homebrew with the
site, add an exception:

```gitignore
!public/roms/*.nes
```
