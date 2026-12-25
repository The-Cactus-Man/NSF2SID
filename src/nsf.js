// NSF-fil + minneskarta + körning av INIT/PLAY.
import { Cpu } from './cpu6502.js';
import { Apu, NES_CLOCK } from './apu.js';

const CHIPS = ['VRC6', 'VRC7', 'FDS', 'MMC5', 'N163', 'Sunsoft 5B'];
const RET = 0x5ff0; // påhittad returadress: när PC hamnar här har rutinen kört klart

export function parseNsf(buf) {
  const d = new Uint8Array(buf);
  if (d.length < 129 || String.fromCharCode(...d.subarray(0, 4)) !== 'NESM' || d[4] !== 0x1a) throw new Error('Not an NSF file');
  const str = o => { let s = ''; for (let i = o; i < o + 32 && d[i]; i++) s += String.fromCharCode(d[i]); return s; };
  const w = o => d[o] | d[o + 1] << 8;
  return {
    songs: d[6], start: d[7], load: w(8), init: w(10), play: w(12),
    title: str(0x0e), artist: str(0x2e), copyright: str(0x4e),
    speed: w(0x6e) || 16666, banks: [...d.subarray(0x70, 0x78)], pal: (d[0x7a] & 3) === 1,
    chips: CHIPS.filter((_, i) => d[0x7b] >> i & 1), data: d.subarray(128),
  };
}

// Använder låten samplingar under den första minuten? (några tiotal ms att ta reda på)
export function usesSamples(nsf, song) {
  const m = new NsfMachine(nsf, song, 48000, true); for (let i = 0; i < 60e6 / nsf.speed; i++) { const h = m.frame().dmc.hit; if (h && h.len > 3) return true; } return false;
}
export class NsfMachine {
  constructor(nsf, song, outRate, quiet = false) {
    this.nsf = nsf;
    const ram = this.ram = new Uint8Array(0x800), wram = new Uint8Array(0x2000);
    const banked = nsf.banks.some(x => x), pad = banked ? nsf.load & 0xfff : nsf.load - 0x8000;
    if (pad < 0) throw new Error('NSF files that load below $8000 are not supported');
    const size = Math.max(0x8000, Math.ceil((pad + nsf.data.length) / 4096) * 4096);
    const rom = new Uint8Array(size); rom.set(nsf.data, pad);
    const bank = banked ? [...nsf.banks] : [0, 1, 2, 3, 4, 5, 6, 7];
    const read = ad => {
      if (ad >= 0x8000) return rom[(bank[ad >> 12 & 7] * 4096 + (ad & 0xfff)) % size];
      if (ad < 0x2000) return ram[ad & 0x7ff];
      if (ad >= 0x6000) return wram[ad & 0x1fff];
      if (ad === 0x4015) return this.apu.status();
      return 0;
    };
    const write = (ad, v) => {
      if (ad < 0x2000) ram[ad & 0x7ff] = v;
      else if (ad >= 0x6000 && ad < 0x8000) wram[ad & 0x1fff] = v;
      else if (ad >= 0x4000 && ad <= 0x4017 && ad !== 0x4014 && ad !== 0x4016) { this.sync(); this.apu.write(ad, v); this.onWrite?.(ad, v); }
      else if (banked && ad >= 0x5ff8 && ad <= 0x5fff) bank[ad & 7] = v;
    };
    this.apu = new Apu(outRate, read);
    this.apu.quiet = quiet;
    this.cpu = new Cpu(read, write);
    this.frac = 0; this.ran = 0; this.base = 0; this.playMax = 0; this.busy = false;
    for (let a = 0x4000; a < 0x4014; a++) this.apu.write(a, 0);
    this.apu.write(0x4015, 0x0f); this.apu.write(0x4017, 0x40);
    this.cpu.a = song; this.cpu.x = nsf.pal ? 1 : 0;
    this.enter(nsf.init);
    this.initCycles = this.exec(NES_CLOCK * 2); // INIT får högst två sekunder
    this.initDone = !this.busy;
    this.busy = false; this.apu.rs.out.length = 0;
  }
  enter(ad) {
    const c = this.cpu; c.sp = 0xff; c.push(RET - 1 >> 8); c.push(RET - 1 & 255); c.pc = ad;
    this.busy = true; this.base = c.cycles; this.ran = 0;
  }
  sync() { const t = this.cpu.cycles - this.base; if (t > this.ran) { this.apu.run(t - this.ran); this.ran = t; } }
  exec(limit) {
    const c = this.cpu;
    while (c.pc !== RET && c.cycles - this.base < limit) c.step();
    this.busy = c.pc !== RET;
    return c.cycles - this.base;
  }
  // Kör en PLAY-period och returnerar ljudchippets tillstånd strax efter att
  // musikrutinen kört och ett kvartsbilds-tick hunnit starta om envelopen.
  frame() {
    const total = NES_CLOCK * this.nsf.speed / 1e6 + this.frac, n = Math.floor(total); this.frac = total - n;
    if (this.busy) { this.base = this.cpu.cycles; this.ran = 0; } else this.enter(this.nsf.play);
    const used = this.exec(n); if (used > this.playMax) this.playMax = used;
    const at = Math.min(n, Math.max(7500, used));
    if (at > this.ran) { this.apu.run(at - this.ran); this.ran = at; }
    const s = this.apu.snapshot();
    if (n > this.ran) this.apu.run(n - this.ran);
    return s;
  }
}
