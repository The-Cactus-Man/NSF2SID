// Minimal C64 för att provköra exporten: 6502 + CIA 1 timer A + två SID.
import { Cpu } from '../src/cpu6502.js';
import { SidChip, SID_CLOCK } from '../src/sid.js';
export class C64 {
  constructor(file, { rate = 48000, sound = true, log } = {}) {
    const d = file, w = o => d[o] << 8 | d[o + 1], ram = this.ram = new Uint8Array(65536).fill(0xaa);
    this.sid2 = 0xd000 | d[0x7a] << 4; this.initA = w(10); this.playA = w(12); this.songs = w(14);
    const load = d[0x7c] | d[0x7d] << 8; ram.set(d.subarray(0x7e), load); this.top = load + d.length - 0x7e; this.load = load;
    this.sid = [new SidChip(rate), new SidChip(rate)]; this.sound = sound; this.t = 0; this.latch = 0xffff; this.t0 = 0; this.log = log; this.bad = [];
    const timer = () => { const e = this.cpu.cycles - this.t0; return this.latch - e % (this.latch + 1); };
    this.key = 0xff; let acked = 0; // $dc0d: har timern slagit runt sedan sist?
    const icr = () => { const n = Math.floor((this.cpu.cycles - this.t0) / (this.latch + 1)), f = n !== acked; acked = n; return f ? 1 : 0; };
    const read = a => a === 0xdc0d ? icr() : a === 0xdc01 ? this.key : a === 0xdc04 ? timer() & 255 : a === 0xdc05 ? timer() >> 8 : a >= 0xd400 && a < 0xd800 ? 0 : ram[a];
    const write = (a, v) => {
      const c = a >= 0xd400 && a < 0xd419 ? 0 : a >= this.sid2 && a < this.sid2 + 25 ? 1 : -1;
      if (c >= 0) { this.sync(); const r = a - (c ? this.sid2 : 0xd400); this.sid[c].write(r, v); this.log?.({ t: this.cpu.cycles, chip: c, reg: r, v }); return; }
      if (a === 0xdc04) this.latch = this.latch & 0xff00 | v; else if (a === 0xdc05) this.latch = this.latch & 255 | v << 8;
      else if (a === 0xdc0e) { if (v & 0x10) this.t0 = this.cpu.cycles; }
      else if (a === 0xd011 || a === 1 || a === 0xdc0d || a === 0xdc00) ram[a] = v;
      else { if (!(a >= 0xf7 && a <= 0xfe) && !(a >= 0x100 && a < 0x200) && !(a >= load && a < this.top)) this.bad.push(a.toString(16)); ram[a] = v; }
    };
    ram[1] = 0x37; this.cpu = new Cpu(read, write); this.max = 0;
  }
  sync() { const n = this.cpu.cycles - this.t; if (n > 0) { if (this.sound) for (const s of this.sid) s.run(n); this.t = this.cpu.cycles; } }
  call(ad, a = 0) { const c = this.cpu; c.sp = 0xfd; c.a = a; c.push(0xff); c.push(0xef); c.pc = ad; const s = c.cycles; while (c.pc !== 0xfff0) { c.step(); if (c.cycles - s > 200000) throw new Error('fastnade vid ' + c.pc.toString(16)); } return c.cycles - s; }
  init(song) { this.call(this.initA, song); this.N = this.latch + 1; this.k = 1; }
  frame() { // avbrott vid timerns nollgenomgång, plus drivrutinens fördröjning
    const at = this.t0 + this.N * this.k++, c = this.cpu; if (c.cycles > at) throw new Error('bildrutan hann inte klart'); c.cycles = at + 60 + (this.k * 7 & 15);
    this.max = Math.max(this.max, this.call(this.playA)); this.sync();
  }
}
export { SID_CLOCK };
