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
    const ack2 = () => { const d = this.d2; const n = Math.floor((this.cpu.cycles - d.t0) / (d.latch + 1)); if (d.want !== d.latch) { d.t0 += n * (d.latch + 1); d.latch = d.want; d.acked = 0; } else d.acked = n; d.line = false; };
    const read = a => a === 0xdd0c || a === 0xdd0d ? (ack2(), a === 0xdd0c ? ram[a] : 0) : a === 0xdc0d ? icr() : a === 0xdc01 ? this.key : a === 0xdc04 ? timer() & 255 : a === 0xdc05 ? timer() >> 8 : a >= 0xd400 && a < 0xd800 ? 0 : ram[a];
    const write = (a, v) => {
      const c = a >= 0xd400 && a < 0xd419 ? 0 : a >= this.sid2 && a < this.sid2 + 25 ? 1 : -1;
      if (c >= 0) { this.sync(); const r = a - (c ? this.sid2 : 0xd400); this.sid[c].write(r, v); this.log?.({ t: this.cpu.cycles, chip: c, reg: r, v }); return; }
      if (a >> 8 === 0xdd) { const d = this.d2, r = a & 15; if (r === 4 || r === 5) { d.want = r === 4 ? d.want & 0xff00 | v : d.want & 255 | v << 8; } else if (r === 14) { if (v & 0x10) { d.latch = d.want; d.t0 = this.cpu.cycles; d.acked = 0; } } else if (r === 13) { if (v & 1) d.mask = v >> 7; } else ram[a] = v; return; }
      if (a === 0x318 || a === 0x319 || a === 0xfffa || a === 0xfffb) { ram[a] = v; return; }
      if (a === 0xdc04) this.latch = this.latch & 0xff00 | v; else if (a === 0xdc05) this.latch = this.latch & 255 | v << 8;
      else if (a === 0xdc0e) { if (v & 0x10) this.t0 = this.cpu.cycles; }
      else if (a === 0xd011 || a === 1 || a === 0xdc0d || a === 0xdc00) ram[a] = v;
      else { if (!(a >= 0xf7 && a <= 0xfe) && !(a >= 0x100 && a < 0x200) && !(a >= load && a < this.top)) this.bad.push(a.toString(16)); ram[a] = v; }
    };
    this.nmis = 0; this.lost = 0; this.d2 = { latch: 0xffff, want: 0xffff, t0: 0, mask: 0, acked: 0, line: false };
    ram[1] = 0x37; this.cpu = new Cpu(read, write); this.max = 0;
  }
  sync() { const n = this.cpu.cycles - this.t; if (n > 0) { if (this.sound) for (const s of this.sid) s.run(n); this.t = this.cpu.cycles; } }
  // NMI från CIA 2 timer A, flanktriggat: nytt först när det förra kvitterats
  nmi() {
    const d = this.d2, c = this.cpu; if (!d.mask || d.line) return false;
    const n = Math.floor((c.cycles - d.t0) / (d.latch + 1)); if (n <= d.acked) return false;
    if (n > d.acked + 1 && this.nmis) this.lost += n - d.acked - 1;
    d.line = true; this.nmis++; c.push(c.pc >> 8); c.push(c.pc & 255); c.push(c.flags()); c.i = 1;
    const rom = this.ram[1] & 2; c.pc = rom ? this.ram[0x318] | this.ram[0x319] << 8 : this.ram[0xfffa] | this.ram[0xfffb] << 8; c.cycles += rom ? 14 : 7; return true;
  }
  idle(until) { // drivrutinen väntar mellan bildrutorna
    const c = this.cpu; c.sp = 0xfd; c.pc = 0xfff0;
    while (this.d2.mask) {
      const d = this.d2, t = Math.max(c.cycles, d.t0 + (d.acked + 1) * (d.latch + 1)); if (t >= until) break;
      c.cycles = t; if (!this.nmi()) break; while (c.pc !== 0xfff0) c.step();
    }
  }
  call(ad, a = 0) { const c = this.cpu; c.sp = 0xfd; c.a = a; c.push(0xff); c.push(0xef); c.pc = ad; const s = c.cycles; while (c.pc !== 0xfff0) { this.nmi(); c.step(); if (c.cycles - s > 200000) throw new Error('fastnade vid ' + c.pc.toString(16)); } return c.cycles - s; }
  init(song) { this.call(this.initA, song); this.N = this.latch + 1; this.k = 1; }
  frame() { // avbrott vid timerns nollgenomgång, plus drivrutinens fördröjning
    const at = this.t0 + this.N * this.k++, c = this.cpu; this.idle(at); if (c.cycles > at + 100) throw new Error('bildrutan hann inte klart'); c.cycles = Math.max(c.cycles, at) + 60 + (this.k * 7 & 15);
    this.max = Math.max(this.max, this.call(this.playA)); this.sync();
  }
}
export { SID_CLOCK };
