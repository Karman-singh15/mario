// More accurate MMC3 (mapper 4) interrupt timing.
//
// jsnes clocks the MMC3 scanline counter once per scanline, at one fixed point
// chosen by the PPU. Real MMC3 hardware has no idea what a scanline is: it
// counts rising edges on PPU address line A12, which go high whenever the PPU
// fetches from the $1000 pattern table. Where that edge falls inside a line
// depends on which table holds backgrounds and which holds sprites.
//
// When a game puts its backgrounds and sprites in particular tables, the true
// edge lands somewhere other than the fixed point jsnes assumes, so the CHR
// bank swap happens at the wrong moment. Backgrounds are fetched before the
// mistimed swap and look right; sprites are fetched during cycles 257-320,
// right where the approximation diverges, and pull tiles from the wrong bank.
//
// The PPU already reports every pattern fetch through latchAccess(), a hook
// that exists for MMC2's CHR latch. A12 is simply bit 12 of that address, so
// the same hook hands us the edges MMC3 actually wants.

const MAPPER_MMC3 = 4;

export function applyMMC3Timing(nes) {
  const mapper = nes && nes.mmap;
  if (!mapper || !nes.rom || nes.rom.mapperType !== MAPPER_MMC3) return false;
  if (mapper.__a12Timing) return true;

  // Capture the real implementations before shadowing them.
  const clockCounter = mapper.clockIrqCounter.bind(mapper);
  const originalLatch = mapper.latchAccess.bind(mapper);

  let a12High = false;

  mapper.latchAccess = (address) => {
    originalLatch(address);

    const high = (address & 0x1000) !== 0;
    if (high && !a12High) clockCounter();   // rising edge
    a12High = high;
  };

  // Real edges drive the counter now, so retire the scanline approximation.
  // Leaving both in place would clock it twice per line.
  mapper.clockIrqCounter = () => {};

  mapper.__a12Timing = true;
  return true;
}
