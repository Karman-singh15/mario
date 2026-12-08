# Task Log

## 2026-12-09 — Reinstall dependencies

**Prompt:** "can you redownload the dependencies after deleting"

**Changed:**
- Deleted `node_modules/` and reinstalled with `npm ci` (550 packages). No tracked files changed.

**Decisions:**
- Task log: asked whether to keep one; user chose **yes**, so this file was created.
- Used `npm ci` instead of `npm install` so the install matches `package-lock.json` exactly and doesn't rewrite the lockfile.
- Did not run `npm audit fix` for the 25 reported vulnerabilities (14 moderate, 9 high, 2 critical): it can bump versions and wasn't asked for.

## 2026-12-09 — Make A, B, Select and Start clickable

**Prompt:** "make the a b select and start buttons also clickable"

**Changed:**
- `src/style.css`: added `transform-style: preserve-3d` to `.console__controls`, `.console__menu`, `.dpad` and `.face`.

**Decisions:**
- The click handlers already existed in `src/main.js` (`[data-btn]` → `setVirtual`), so no JS change was needed. The real problem was hit-testing: the console is turned with `rotateY(-8deg)` and `preserve-3d`, but the key wrappers were flat. On the far (right) side of the turned shell, the flat wrapper hit-tested in front of its own keys. A, B and Start were swallowed; the D-pad and Select, on the near side, worked.
- Fixed it by keeping the wrappers in the 3D context instead of toggling `pointer-events`. That way the keys' existing Z offsets actually put them in front of the shell, and no other element can be hit-tested ahead of them.
- Checked in the browser: every button's center hits the right button, real clicks on A, B, Select and Start fire, and the console looks the same as before.

## 2026-12-09 — Pink accent on the game list

**Prompt:** "make this is also a little accent of the pink we are using" (with a screenshot of the "Play one of these" list)

**Changed:**
- `src/style.css`, `.menu__note`: genre labels (Adventure, Platformer, Puzzle) now use `color-mix(var(--accent) 75%, var(--muted))`, a softened pink.
- `src/style.css`, `.menu__item:hover`: the hover background is now 12% accent instead of 8% ink.

**Decisions:**
- Kept it to "a little": game titles stay white, so the pink is limited to the small mono labels and the hover state. The selected game is still the only full-pink row.
- Reused `--accent` and the same 12% tint as the `.btn-quiet--accent` hover, so the list matches the "Insert your own cartridge" button beneath it. Both themes pick it up through the variable.

## 2026-12-09 — Outline around the game list

**Prompt:** "also add smart outline around this" (the "Play one of these" list)

**Changed:**
- `src/style.css`, `.menu`: added `padding: 4px`, a 1px border mixing 28% `--accent` into `--rule`, and `border-radius: 14px`.

**Decisions:**
- "Smart" taken to mean an outline that fits the rows inside rather than a plain box. The rows have a 10px radius and sit 4px inside, so the outline uses 14px (10 + 4) and the corners stay concentric. The hover highlight lines up with the frame.
- Tinted the border faintly pink so it belongs with the accent labels added in the previous change, without competing with the selected row or the accent button below.
- Checked that the 3 games still fit inside `max-height: 9.5rem` without scrolling.

## 2026-12-09 — Twitter and LinkedIn links in the byline

**Prompt:** "CSS, a canvas, and a 6502 instead of this add my twitter and linkedin links"

**Changed:**
- `index.html`: replaced the "CSS, a canvas, and a 6502" line under "Built by Karman Singh" with links to the user's X/Twitter and LinkedIn profiles (URLs given by the user in chat). Both open in a new tab with `rel="noopener"`.
- `src/style.css`: added `.byline .byline__links { display: flex; gap: 1rem; }` so the two links sit side by side.

**Decisions:**
- Asked for the profile URLs instead of guessing handles.
- Reused the existing `.picker__link` style (accent text, soft accent underline) so the links match the rest of the page's pink accent.
- Used Phosphor's `ph-x-logo` and `ph-linkedin-logo` icons, already installed via `@phosphor-icons/web`, so no new dependency.
- Labelled the X link "Twitter" because that's what the user called it.
- Used a more specific selector instead of `!important` to override `.byline span { display: block }`.

## 2026-12-09 — Fix scrambled Mario characters (jsnes sprite bug)

**Prompt:** "why are the mario characters weird fix that?" (with a screenshot of the SMB3 title screen showing broken sprites)

**Root cause:** jsnes 2.1.0 has an off-by-one bug in its 8x16 sprite renderer (`node_modules/jsnes/src/ppu/index.js`). For odd tile indexes (pattern table `$1000`) it uses `(sprTile & 0xfe) - 1 + 256`, one tile too early, so every 8x16 sprite from that table draws mismatched halves. SMB3 draws its characters exactly this way.
- Ruled out our own MMC3 timing patch (`src/mmc3-timing.js`) first: headless renders of SMB3 with and without it matched pixel for pixel, and both were broken.
- Confirmed the fix headlessly: correcting that one line made the Goomba, Koopa shell, Mario and Buzzy Beetle render correctly. Then checked again in the running app.

**Changed:**
- New `scripts/patch-jsnes.mjs`: replaces the buggy expression with `topTileNum + 256`. Does nothing if the bug isn't there, so it's safe to run repeatedly.
- `package.json`: added `"postinstall": "node scripts/patch-jsnes.mjs"`, so every `npm install` / `npm ci` (locally and on deploy) re-applies the fix. Checked with a clean `npm ci`. The lockfile is unchanged.

**Options considered:**
1. **Upgrade to jsnes 3.1.0**: its rewritten sprite code doesn't have the bug, but 3.x save states carry a version number and reject saves from 2.x (2.1.0 writes none). Every existing local and Supabase-synced save would stop loading. Not chosen; this is a bigger decision for the user.
2. **`patch-package`**: would work, but adds a dependency for a one-line string replace.
3. **Edit `node_modules` by hand**: would be wiped on the next install or deploy.
4. **Chosen: a small postinstall script.** No new dependency, saves keep working, and the script says to delete it when upgrading jsnes.
- Had to restart the dev server, because Vite caches a pre-bundled copy of jsnes. Restarted after the clean install; it's still on port 5174.

## 2026-12-09 — Commit and push

**Prompt:** "commit and push", then "use" to approve the proposed message.

**Changed:**
- Committed `e05d511` ("fix scrambled sprites, make every console key clickable") on `main` and pushed to `origin`. It covers `index.html`, `package.json`, `src/style.css`, `scripts/patch-jsnes.mjs` and `TASK_LOG.md`.

**Decisions:**
- One commit for all of today's changes, in the repo's lowercase style, with a bullet per change. The user approved the message as proposed.
- Committed straight to `main` (the checked-out branch), with no attribution trailer, per the user's standing rules.

## 2026-12-09 — Each user stocks their own shelf, kept in their browser

**Prompt:** "here just say login and drop your nes files to stockup and then store every users game in their local browser" (screenshot of the empty "Play one of these" shelf on the deployed site). Mid-task: "also if there is no game rem the pink outline and also" (message cut off).

**Changed:**
- `src/rom-store.js`: added `addToShelf(userId, romId, name, bytes)` and `listShelf(userId)`. They store into the existing IndexedDB database (`gameboy-rom-store`), keyed `shelf:<userId>:<romId>`.
- `src/main.js`:
  - Dropping or choosing a `.nes` while signed in also adds it to that account's shelf.
  - The shelf is now drawn by `renderShelf()`: the site's own games (from `library.json`) plus the signed-in account's games. It redraws on sign-in, sign-out, account switch, and after a game is added.
  - Shelf games carry their bytes, so `insertFromShelf` skips the fetch for them.
  - Removed the dev-only "Shelf empty. Add a .nes to public/roms/…" message; `library.js` already warns in the dev console.
- `index.html`: the empty-shelf text is now "**Log in** and drop your .nes files to stock up". "Log in" is a button that opens the Clerk sign-in, styled like the page's other links. Once signed in it reads "Drop your .nes files onto this page to stock up."
- `src/style.css`: `.menu:empty { display: none; }` hides the pink outline when there are no games, and `.picker__signin` strips the button chrome off the "Log in" link.

**Decisions:**
- ROMs never leave the device: IndexedDB only, nothing uploaded to Supabase. That keeps the site from hosting anyone's cartridges, the same line drawn in the previous entry.
- Keyed by user id plus ROM fingerprint (`romFingerprint`, already used for saves), so the same file dropped twice is stored once, and each account only sees its own games on a shared browser.
- Signed out, dropping a file still plays it as before. It just isn't stocked, since the user asked for stocking to follow login.
- Reused the existing DB and helpers instead of a new store, and reused `.picker__link` for the login link.
- Gave signed-in users their own sentence; otherwise hiding "Log in" would have left "and drop your .nes files…".
- No way to remove a game from the shelf yet; left for when it's asked for.

**Verified in the browser** (with the local commercial ROMs moved aside temporarily to mimic the deploy, then restored): signed out shows the login line and no outline; signed in shows the drop line; a dropped test cartridge appears on the shelf, isn't duplicated when dropped again, survives eject and a page reload, and isn't visible to a different account or when signed out. The sign-in was faked in the dev page only, and the test entries were deleted afterwards.

## 2026-12-09 — Commit the per-user shelf; customisable keys

**Prompt:** "yes use these and after that also the keys here like make them so i can set them as my own preference and make it clear that it can be customised"

**Committed:** `3c4b916` ("let each account stock its own shelf, kept in the browser") on `main`, pushed to `origin`, with the message the user approved.

**Changed (not committed yet):**
- `src/controls.js`: key bindings are now data instead of hardcoded `if`s. The defaults are the same as before (arrows/WASD, Z/Space, X, Enter, Shift). Added `rebind`, `reset`, `customised`, `keyLabel` and a `RESERVED` set. Bindings are saved to `localStorage` (`handheld:keys`) and read back on load; unreadable storage falls back to the defaults. Any bound key now suppresses the browser's default action (it used to be only arrows, Space and Enter), except when Cmd, Ctrl or Alt is held, so browser shortcuts still work.
- `index.html`: in the "How to play" panel, every key hint is now a clickable keycap: Move gets four (↑ ↓ ← →), and Jump, Run, Start and a new **Select** row get one each. Added a note under the title: "Click a key to change it. Your keys are saved in this browser." It has a keyboard icon and a "Reset to defaults" link that only appears once something has been changed.
- `src/main.js`: rebinding UI. Click a keycap and it shows "Press a key"; the next key press is captured before the game or the page sees it. Escape or clicking elsewhere cancels. The status line confirms ("Jump is now K"). The legend's highlight-while-held now includes Select. "Press Start to begin" follows the Start binding instead of a hardcoded Enter.
- `src/emulator.js`: the on-screen "ENTER OR CLICK START" now shows whatever key Start is bound to.
- `src/style.css`: styles for the keycaps (hover and "press a key" states in the accent), the note and the reset link.

**Decisions:**
- Saved per browser in `localStorage`, not per account, since key preferences depend on the keyboard in front of you more than on who's signed in. Easy to move to the account later.
- A rebound button gets exactly one key (dropping secondary defaults like WASD and Space for that button). This keeps "what does this button use" readable from the single keycap.
- Choosing a key that another button already uses **swaps** them rather than leaving the other button with no key.
- Reserved keys: Escape (cancels), Tab (keyboard navigation), F5 and F8 (quick save and load). Pressing one shows "… is kept for the page" and keeps waiting.
- The keycap is blurred after each rebind; otherwise pressing Space in-game would re-open the focused button.

**Verified in the browser** with real clicks and key presses: rebinding Jump to K, swapping Jump onto X (Run took K), Tab refused, Escape cancels, bindings survive a reload, reset restores the defaults and clears storage, a rebound key drives the pad and the old key no longer does. The test bindings were reset afterwards. Build and the MMC3 test still pass.
