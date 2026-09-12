import { applyMMC3Timing } from './mmc3-timing.js';

function makeNes(mapperType = 4) {
  let clocks = 0;
  const mapper = {
    clockIrqCounter() { clocks++; },
    latchAccess() {},
  };
  const nes = { mmap: mapper, rom: { mapperType } };
  return { nes, mapper, clocks: () => clocks };
}

function scanline(mapper, bgBase, sprBase) {
  for (let t = 0; t < 32; t++) mapper.latchAccess(bgBase + t * 16 + 8);   // background
  for (let s = 0; s < 8; s++) mapper.latchAccess(sprBase + s * 16 + 8);   // sprites
}

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = got === want;
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: got ${got}, want ${want}`);
};

// Background in $0000, sprites in $1000: one rising edge per line.
{
  const { nes, mapper, clocks } = makeNes();
  check('patch applied', applyMMC3Timing(nes), true);
  for (let l = 0; l < 10; l++) scanline(mapper, 0x0000, 0x1000);
  check('bg $0000 / spr $1000 -> 1 clock per line', clocks(), 10);
}

// Reversed tables: still exactly one edge per line, at a different moment.
{
  const { nes, mapper, clocks } = makeNes();
  applyMMC3Timing(nes);
  for (let l = 0; l < 10; l++) scanline(mapper, 0x1000, 0x0000);
  check('bg $1000 / spr $0000 -> 1 clock per line', clocks(), 10);
}

// Everything in the low table: A12 never rises, so the counter never clocks.
{
  const { nes, mapper, clocks } = makeNes();
  applyMMC3Timing(nes);
  for (let l = 0; l < 10; l++) scanline(mapper, 0x0000, 0x0000);
  check('all fetches low -> no clocks', clocks(), 0);
}

// The scanline approximation must be retired, or the counter double-clocks.
{
  const { nes, mapper, clocks } = makeNes();
  applyMMC3Timing(nes);
  for (let i = 0; i < 50; i++) mapper.clockIrqCounter();
  check('scanline path disabled', clocks(), 0);
}

// Non-MMC3 carts must be left completely alone.
{
  const { nes, mapper, clocks } = makeNes(1);
  check('MMC1 not patched', applyMMC3Timing(nes), false);
  mapper.clockIrqCounter();
  check('MMC1 counter untouched', clocks(), 1);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
