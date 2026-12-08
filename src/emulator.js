import { NES, Controller } from 'jsnes';
import { Controls, keyLabel } from './controls.js';
import { applyMMC3Timing } from './mmc3-timing.js';
import { romFingerprint } from './save-state.js';

const NES_WIDTH = 256;
const NES_HEIGHT = 240;
const FRAME_SIZE = NES_WIDTH * NES_HEIGHT;
const SCALE = 2;

// Ring buffer for audio. Must be a power of two so the mask wraps cleanly.
const SAMPLE_COUNT = 8 * 1024;
const SAMPLE_MASK = SAMPLE_COUNT - 1;
const AUDIO_BUFFERING = 512;

// Map our abstract pad to NES controller 1.
const BUTTON_MAP = {
  up: Controller.BUTTON_UP,
  down: Controller.BUTTON_DOWN,
  left: Controller.BUTTON_LEFT,
  right: Controller.BUTTON_RIGHT,
  a: Controller.BUTTON_A,
  b: Controller.BUTTON_B,
  start: Controller.BUTTON_START,
  select: Controller.BUTTON_SELECT
};

export class Emulator {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = NES_WIDTH;
    this.canvas.height = NES_HEIGHT;
    this.ctx = this.canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;

    // The shell is tilted, so the screen is never axis-aligned to the device
    // grid. Presenting the frame at 2x gives the rotation twice the samples to
    // filter from; an exact 2x nearest upscale loses nothing on the way there.
    this.output = document.createElement('canvas');
    this.output.width = NES_WIDTH * SCALE;
    this.output.height = NES_HEIGHT * SCALE;
    this.outputCtx = this.output.getContext('2d');
    this.outputCtx.imageSmoothingEnabled = false;

    this.imageData = this.ctx.createImageData(NES_WIDTH, NES_HEIGHT);
    // A 32-bit view over the same bytes lets us copy a whole pixel per write.
    this.frameBuffer = new Uint32Array(this.imageData.data.buffer);
    this.frameBuffer.fill(0xff000000);

    this.controls = new Controls();
    this.prevKeys = {};

    this.state = 'NO_ROM'; // NO_ROM | READY | RUNNING | CRASHED
    this.powered = false;  // the physical switch on the shell
    this.romName = null;
    // Kept so the cartridge can be re-seated on a reset, and so snapshots can
    // be filed under the cartridge itself rather than its filename.
    this.romBytes = null;
    this.romId = null;
    this.message = 'NO CARTRIDGE';
    this.frameAccumulator = 0;

    // --- Audio ---
    this.audioCtx = null;
    this.audioNode = null;
    this.audioL = new Float32Array(SAMPLE_COUNT);
    this.audioR = new Float32Array(SAMPLE_COUNT);
    this.audioWrite = 0;
    this.audioRead = 0;

    this.nes = new NES({
      onFrame: (buffer) => {
        // jsnes hands back 0x00BBGGRR ints; on little-endian hosts ORing in
        // full alpha gives us RGBA directly.
        for (let i = 0; i < FRAME_SIZE; i++) {
          this.frameBuffer[i] = 0xff000000 | buffer[i];
        }
      },
      onAudioSample: (left, right) => {
        this.audioL[this.audioWrite] = left;
        this.audioR[this.audioWrite] = right;
        this.audioWrite = (this.audioWrite + 1) & SAMPLE_MASK;
      },
      onStatusUpdate: (s) => console.log('[nes]', s),
      sampleRate: 48000
    });
  }

  getCanvas() {
    return this.output;
  }

  // Everything draws into the native 256x240 buffer; this is the only place
  // it is enlarged for display.
  present() {
    this.outputCtx.drawImage(
      this.canvas, 0, 0, this.output.width, this.output.height
    );
  }

  // --- ROM handling -------------------------------------------------------

  loadROM(bytes, name = 'cartridge') {
    try {
      this.nes.loadROM(bytes);
      if (applyMMC3Timing(this.nes)) console.log('[nes] MMC3: using A12 edge timing');
      this.romBytes = bytes;
      this.romId = romFingerprint(bytes);
      this.romName = name;
      this.state = 'READY';
      this.message = 'PRESS START';
      return true;
    } catch (e) {
      console.error('ROM load failed:', e);
      this.romBytes = null;
      this.romId = null;
      this.state = 'NO_ROM';
      this.message = 'BAD ROM';
      return false;
    }
  }

  // --- Power -------------------------------------------------------------

  setPower(on) {
    if (on === this.powered) return;
    this.powered = on;

    if (on) {
      this.initAudio();
      if (this.state === 'READY') this.start();
      return;
    }

    // Cutting power stops emulation and silences the APU, but the cartridge
    // stays in the slot, so flicking the switch back on resumes from a boot.
    if (this.state === 'RUNNING') this.state = 'READY';
    this.releaseAll();
    this.flushAudio();
    if (this.audioCtx && this.audioCtx.state === 'running') this.audioCtx.suspend();
  }

  releaseAll() {
    for (const name in this.controls.keys) this.controls.keys[name] = false;
  }

  start() {
    if (!this.powered) return;
    if (this.state === 'READY' || this.state === 'CRASHED') {
      if (this.state === 'CRASHED') this.reset();
      this.state = 'RUNNING';
      this.initAudio();
    }
  }

  reset() {
    if (!this.romBytes) return;
    // nes.reset() clears CPU memory but never re-seats the cartridge, so the
    // 6502 would come up on an empty bus and crash on the first opcode.
    // Re-loading the ROM does the reset and maps the banks back in.
    this.nes.loadROM(this.romBytes);
    // loadROM builds a fresh mapper, so the timing patch has to be reapplied
    // or a restart silently drops back to scanline counting.
    applyMMC3Timing(this.nes);
    this.flushAudio();
    this.releaseAll();
    this.prevKeys = {};
    this.frameAccumulator = 0;
    this.state = 'RUNNING';
  }

  // Pull the cartridge: stop emulating, silence the APU, and drop the screen
  // back to the attract state.
  eject() {
    this.state = 'NO_ROM';
    this.romName = null;
    this.romBytes = null;
    this.romId = null;
    this.message = 'NO CARTRIDGE';
    this.frameAccumulator = 0;

    // Drop queued audio, or the last tone hangs until the buffer drains.
    this.flushAudio();
    if (this.audioCtx && this.audioCtx.state === 'running') this.audioCtx.suspend();

    // Let go of anything the pad was holding.
    for (const name in this.controls.keys) this.controls.keys[name] = false;
    this.prevKeys = {};

    this.frameBuffer.fill(0xff000000);
  }

  // --- Snapshots ----------------------------------------------------------
  //
  // jsnes can serialise the whole machine, and restoring one is bit-exact: the
  // same inputs from a restored snapshot produce the same frames as the run it
  // was taken from. That is what makes this a save rather than an approximation.

  // Only a booted machine is worth freezing; a cartridge still sitting on
  // PRESS START has no progress in it yet.
  canSnapshot() {
    return this.state === 'RUNNING';
  }

  saveState() {
    if (!this.canSnapshot()) return null;
    return { state: this.nes.toJSON(), thumb: this.thumbnail() };
  }

  loadState(state) {
    if (!this.romBytes || !state) return false;

    try {
      this.nes.fromJSON(state);
    } catch (e) {
      // fromJSON resets the machine before it restores, so a snapshot that
      // fails halfway leaves nothing runnable behind. Re-seat the cartridge
      // rather than hand back a dead console.
      console.error('Could not restore save state:', e);
      this.reset();
      return false;
    }

    // fromJSON goes through nes.reset(), which builds a fresh mapper.
    applyMMC3Timing(this.nes);
    this.flushAudio();

    // The pad inside the snapshot is whatever was held when it was taken;
    // clearing both sides means the next syncInput lifts every button, so a
    // key held during the load does not stay stuck down after it.
    this.releaseAll();
    this.prevKeys = {};
    this.frameAccumulator = 0;
    this.state = 'RUNNING';
    return true;
  }

  // A half-size still of the screen, small enough to sit beside a slot.
  thumbnail() {
    if (!this.thumbCanvas) {
      this.thumbCanvas = document.createElement('canvas');
      this.thumbCanvas.width = NES_WIDTH / 2;
      this.thumbCanvas.height = NES_HEIGHT / 2;
      this.thumbCtx = this.thumbCanvas.getContext('2d');
    }
    // Straight from the live frame buffer, not the canvas, so the still is the
    // frame being saved even if the snapshot beats the next draw.
    this.ctx.putImageData(this.imageData, 0, 0);
    this.thumbCtx.drawImage(
      this.canvas, 0, 0, this.thumbCanvas.width, this.thumbCanvas.height
    );
    try {
      return this.thumbCanvas.toDataURL('image/webp', 0.6);
    } catch (e) {
      return null;
    }
  }

  // --- Audio --------------------------------------------------------------

  // Drops whatever the APU has already queued. Without it the old tone keeps
  // playing out of the ring buffer after the machine underneath it changed.
  flushAudio() {
    this.audioRead = 0;
    this.audioWrite = 0;
    this.audioL.fill(0);
    this.audioR.fill(0);
  }

  // Must be called from a user gesture or the context stays suspended.
  initAudio() {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
      return;
    }

    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;

    this.audioCtx = new Ctx({ sampleRate: 48000 });
    // ScriptProcessorNode is deprecated but is still the most reliable way to
    // pull from a sample-at-a-time emulator source across browsers.
    this.audioNode = this.audioCtx.createScriptProcessor(AUDIO_BUFFERING, 0, 2);
    this.audioNode.onaudioprocess = (e) => this.fillAudio(e);
    this.audioNode.connect(this.audioCtx.destination);
  }

  fillAudio(e) {
    const left = e.outputBuffer.getChannelData(0);
    const right = e.outputBuffer.getChannelData(1);
    const size = left.length;

    let available = (this.audioWrite - this.audioRead) & SAMPLE_MASK;
    if (available < size) {
      // Starved: output silence rather than replaying stale samples.
      left.fill(0);
      right.fill(0);
      return;
    }
    // If we have drifted far ahead, skip forward so latency stays bounded.
    if (available > size * 6) {
      this.audioRead = (this.audioWrite - size * 2) & SAMPLE_MASK;
    }

    for (let i = 0; i < size; i++) {
      const idx = (this.audioRead + i) & SAMPLE_MASK;
      left[i] = this.audioL[idx];
      right[i] = this.audioR[idx];
    }
    this.audioRead = (this.audioRead + size) & SAMPLE_MASK;
  }

  // --- Input --------------------------------------------------------------

  syncInput() {
    const keys = this.controls.keys;
    for (const name in BUTTON_MAP) {
      const down = !!keys[name];
      if (down !== this.prevKeys[name]) {
        if (down) this.nes.buttonDown(1, BUTTON_MAP[name]);
        else this.nes.buttonUp(1, BUTTON_MAP[name]);
        this.prevKeys[name] = down;
      }
    }
  }

  // --- Loop ---------------------------------------------------------------

  update(dt) {
    if (!this.powered || this.state !== 'RUNNING') return;

    this.syncInput();

    // The NES runs at a fixed ~60Hz; pace it independently of display rate,
    // catching up at most a few frames so a stall never snowballs.
    this.frameAccumulator += dt;
    const step = 1 / 60;
    let frames = 0;
    while (this.frameAccumulator >= step && frames < 4) {
      this.frameAccumulator -= step;
      frames++;
      try {
        this.nes.frame();
      } catch (e) {
        console.error('Emulation crashed:', e);
        this.state = 'CRASHED';
        this.message = 'CRASHED';
        return;
      }
    }
    if (this.frameAccumulator > step * 8) this.frameAccumulator = 0;
  }

  draw() {
    if (!this.powered) {
      this.drawDarkScreen();
    } else if (this.state === 'RUNNING') {
      this.ctx.putImageData(this.imageData, 0, 0);
    } else {
      this.drawIdleScreen();
    }
    this.present();
  }

  // A dead LCD: not black, just the faint sheen of an unlit panel.
  drawDarkScreen() {
    const ctx = this.ctx;
    ctx.fillStyle = '#2f3330';
    ctx.fillRect(0, 0, NES_WIDTH, NES_HEIGHT);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.10)';
    for (let y = 0; y < NES_HEIGHT; y += 2) ctx.fillRect(0, y, NES_WIDTH, 1);
  }

  // The dot-matrix "no cartridge" screen, in Game Boy greens.
  drawIdleScreen() {
    const ctx = this.ctx;
    const t = performance.now();

    ctx.fillStyle = '#9bbc0f';
    ctx.fillRect(0, 0, NES_WIDTH, NES_HEIGHT);

    // Subtle scanline texture so the panel reads as a real LCD.
    ctx.fillStyle = 'rgba(15, 56, 15, 0.06)';
    for (let y = 0; y < NES_HEIGHT; y += 2) ctx.fillRect(0, y, NES_WIDTH, 1);

    ctx.fillStyle = '#0f380f';
    ctx.textAlign = 'center';

    ctx.font = '16px "Press Start 2P", monospace';
    ctx.fillText(this.message, NES_WIDTH / 2, 100);

    ctx.font = '8px "Press Start 2P", monospace';
    if (this.state === 'NO_ROM') {
      ctx.fillText('DROP A .NES FILE', NES_WIDTH / 2, 136);
      ctx.fillText('ONTO THE SCREEN', NES_WIDTH / 2, 152);
    } else if (this.state === 'READY') {
      // Blink so it reads as an attract screen.
      if (Math.floor(t / 500) % 2 === 0) {
        ctx.fillText(`${keyLabel(this.controls.bindings.start[0]).toUpperCase()}  OR  CLICK START`, NES_WIDTH / 2, 140);
      }
      ctx.fillText(this.romName.slice(0, 24).toUpperCase(), NES_WIDTH / 2, 176);
    } else if (this.state === 'CRASHED') {
      ctx.fillText('PRESS START TO RESET', NES_WIDTH / 2, 140);
    }
  }
}
