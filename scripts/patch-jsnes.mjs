// Fixes an off-by-one in jsnes 2.1.0's 8x16 sprite renderer. Runs on postinstall.
//
// For an odd tile index (pattern table $1000), jsnes looks up the top tile as
// `(sprTile & 0xfe) - 1 + 256`, one tile too early, so every 8x16 sprite from
// that table draws the wrong halves. SMB3's characters come out scrambled.
// jsnes 3.x rewrote this code, but its save states reject ones made by 2.x, so
// we patch instead. Delete this script when upgrading jsnes.
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../node_modules/jsnes/src/ppu/index.js', import.meta.url);
const bug = '? topTileNum - 1 + 256 : topTileNum;';
const src = readFileSync(file, 'utf8');

if (src.includes(bug)) {
  writeFileSync(file, src.replace(bug, '? topTileNum + 256 : topTileNum;'));
  console.log('patch-jsnes: fixed 8x16 sprite tile index');
}
