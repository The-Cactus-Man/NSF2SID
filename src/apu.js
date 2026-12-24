// NES 2A03 APU. Används både som källa till översättaren (snapshot) och som
// referensljud, så att SID-versionen kan jämföras med originalet.
import { Resampler, HighPass } from './resampler.js';

export const NES_CLOCK = 1789773;
const LENGTHS = [10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14, 12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30];
const DUTY = [[0, 1, 0, 0, 0, 0, 0, 0], [0, 1, 1, 0, 0, 0, 0, 0], [0, 1, 1, 1, 1, 0, 0, 0], [1, 0, 0, 1, 1, 1, 1, 1]];
export const NOISE_PERIOD = [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068];
export const DMC_PERIOD = [428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54];
const DECIM = 8;

class Envelope {
  constructor() { this.start = 0; this.div = 0; this.decay = 0; this.reg = 0x10; }
  clock() {
    if (this.start) { this.start = 0; this.decay = 15; this.div = this.reg & 15; }
    else if (this.div-- <= 0) { this.div = this.reg & 15; if (this.decay) this.decay--; else if (this.reg & 0x20) this.decay = 15; }
  }
  get vol() { return this.reg & 0x10 ? this.reg & 15 : this.decay; }
}
class Pulse {
  constructor(ones) { this.ones = ones; this.env = new Envelope(); this.t = 0; this.cnt = 0; this.seq = 0; this.len = 0; this.on = 0; this.sweep = 0; this.sdiv = 0; this.reload = 0; }
  target() { const d = this.t >> (this.sweep & 7); return this.sweep & 8 ? this.t - d - this.ones : this.t + d; }
  half() {
    if (this.len && !(this.env.reg & 0x20)) this.len--;
    if (this.sdiv === 0 && this.sweep & 0x80 && this.sweep & 7 && this.t >= 8 && this.target() <= 0x7ff) this.t = Math.max(0, this.target());
    if (this.sdiv === 0 || this.reload) { this.sdiv = this.sweep >> 4 & 7; this.reload = 0; } else this.sdiv--;
  }
  get level() { return !this.len || this.t < 8 || (!(this.sweep & 8) && this.target() > 0x7ff) ? 0 : this.env.vol; }
}

export class Apu {
  constructor(outRate, readMem) {
    this.readMem = readMem;
    this.p = [new Pulse(1), new Pulse(0)];
    this.tri = { ctl: 0, t: 0, cnt: 0, seq: 0, len: 0, lin: 0, reload: 0, on: 0 };
    this.noi = { env: new Envelope(), reg: 0, cnt: 0, lfsr: 1, len: 0, on: 0 };
    this.dmc = { reg: 0, dac: 0, addr: 0, len: 0, cur: 0, left: 0, buf: 0, bits: 0, cnt: 428, silent: 1, used: false, hit: null, part: 0 };
    this.fcnt = 0; this.fstep = 0; this.mode5 = 0; this.even = 0;
    this.mute = [0, 0, 0, 0, 0];
    this.rs = new Resampler(NES_CLOCK / DECIM, outRate); this.hp = new HighPass(37, NES_CLOCK / DECIM);
    this.acc = 0; this.accN = 0;
  }
  write(ad, v) {
    const r = ad - 0x4000;
    if (r < 8) {
      const p = this.p[r >> 2];
      switch (r & 3) {
        case 0: p.env.reg = v; break;
        case 1: p.sweep = v; p.reload = 1; break;
        case 2: p.t = p.t & 0x700 | v; break;
        case 3: p.t = p.t & 0xff | (v & 7) << 8; if (p.on) p.len = LENGTHS[v >> 3]; p.seq = 0; p.env.start = 1; break;
      }
      return;
    }
    const t = this.tri, n = this.noi, d = this.dmc;
    switch (r) {
      case 0x08: t.ctl = v; break;
      case 0x0a: t.t = t.t & 0x700 | v; break;
      case 0x0b: t.t = t.t & 0xff | (v & 7) << 8; if (t.on) t.len = LENGTHS[v >> 3]; t.reload = 1; break;
      case 0x0c: n.env.reg = v; break;
      case 0x0e: n.reg = v; break;
      case 0x0f: if (n.on) n.len = LENGTHS[v >> 3]; n.env.start = 1; break;
      case 0x10: d.reg = v; break;
      case 0x11: d.dac = v & 0x7f; break;
      case 0x12: d.addr = 0xc000 + v * 64; break;
      case 0x13: d.len = v * 16 + 1; break;
      case 0x15:
        for (let i = 0; i < 2; i++) { this.p[i].on = v >> i & 1; if (!this.p[i].on) this.p[i].len = 0; }
        t.on = v >> 2 & 1; if (!t.on) t.len = 0;
        n.on = v >> 3 & 1; if (!n.on) n.len = 0;
        if (v & 16) { if (!d.left) { d.cur = d.addr; d.left = d.len; d.used = true; d.hit = { addr: d.addr, len: d.len, bytes: this.sample(d.addr, d.len) }; } } else d.left = 0;
        break;
      case 0x17: this.mode5 = v >> 7; this.fcnt = 0; this.fstep = 0; if (this.mode5) { this.quarter(); this.half(); } break;
    }
  }
  sample(addr, len) { const b = new Uint8Array(len); for (let i = 0, a = addr; i < len; i++, a = a === 0xffff ? 0x8000 : a + 1) b[i] = this.readMem(a); return b; }
  status() {
    return (this.p[0].len ? 1 : 0) | (this.p[1].len ? 2 : 0) | (this.tri.len ? 4 : 0) | (this.noi.len ? 8 : 0) | (this.dmc.left ? 16 : 0);
  }
  quarter() {
    this.p[0].env.clock(); this.p[1].env.clock(); this.noi.env.clock();
    const t = this.tri;
    if (t.reload) t.lin = t.ctl & 0x7f; else if (t.lin) t.lin--;
    if (!(t.ctl & 0x80)) t.reload = 0;
  }
  half() {
    this.p[0].half(); this.p[1].half();
    if (this.tri.len && !(this.tri.ctl & 0x80)) this.tri.len--;
    if (this.noi.len && !(this.noi.env.reg & 0x20)) this.noi.len--;
  }
  frameTick() {
    const s = this.fstep;
    if (this.mode5) { if (s !== 3) this.quarter(); if (s === 1 || s === 4) this.half(); this.fstep = (s + 1) % 5; }
    else { this.quarter(); if (s & 1) this.half(); this.fstep = (s + 1) & 3; }
  }
  dmcClock() {
    const d = this.dmc; d.cnt = DMC_PERIOD[d.reg & 15];
    if (!d.bits) {
      if (d.left) {
        d.buf = this.readMem(d.cur); d.cur = d.cur === 0xffff ? 0x8000 : d.cur + 1; d.silent = 0; d.bits = 8;
        if (--d.left === 0 && d.reg & 0x40) { d.cur = d.addr; d.left = d.len; }
      } else { d.silent = 1; d.bits = 8; }
    }
    if (!d.silent) { if (d.buf & 1) { if (d.dac <= 125) d.dac += 2; } else if (d.dac >= 2) d.dac -= 2; }
    d.buf >>= 1; d.bits--;
  }
  run(cycles) {
    if (this.quiet) { // bara tillståndet, inget ljud (för export)
      const d = this.dmc;
      if (d.left) { // byte som hunnit spelas
        d.part += cycles; const per = 8 * DMC_PERIOD[d.reg & 15], k = Math.floor(d.part / per); d.part -= k * per;
        d.left = d.left > k ? d.left - k : d.reg & 0x40 ? d.len - (k - d.left) % d.len : 0;
      }
      while (cycles > 0) { const n = Math.min(cycles, 7457 - this.fcnt); cycles -= n; if ((this.fcnt += n) >= 7457) { this.fcnt = 0; this.frameTick(); } }
 return;
    }
    const [a, b] = this.p, t = this.tri, n = this.noi, m = this.mute;
    for (let c = 0; c < cycles; c++) {
      if (++this.fcnt >= 7457) { this.fcnt = 0; this.frameTick(); }
      if (this.even ^= 1) {
        if (a.cnt-- <= 0) { a.cnt = a.t; a.seq = (a.seq + 1) & 7; }
        if (b.cnt-- <= 0) { b.cnt = b.t; b.seq = (b.seq + 1) & 7; }
      }
      if (t.cnt-- <= 0) { t.cnt = t.t; if (t.len && t.lin && t.t >= 2) t.seq = (t.seq + 1) & 31; }
      if (--n.cnt <= 0) { n.cnt = NOISE_PERIOD[n.reg & 15]; const f = (n.lfsr ^ n.lfsr >> (n.reg & 0x80 ? 6 : 1)) & 1; n.lfsr = n.lfsr >> 1 | f << 14; }
      if (--this.dmc.cnt <= 0) this.dmcClock();
      if (++this.accN === DECIM) {
        this.accN = 0;
        const pa = !m[0] && DUTY[a.env.reg >> 6][a.seq] ? a.level : 0, pb = !m[1] && DUTY[b.env.reg >> 6][b.seq] ? b.level : 0;
        const tr = m[2] ? 0 : t.seq < 16 ? 15 - t.seq : t.seq - 16;
        const no = !m[3] && n.len && !(n.lfsr & 1) ? n.env.vol : 0, dm = m[4] ? 0 : this.dmc.dac;
        const pu = pa + pb ? 95.88 / (8128 / (pa + pb) + 100) : 0;
        const x = tr / 8227 + no / 12241 + dm / 22638;
        this.rs.push(this.hp.run(pu + (x ? 159.79 / (1 / x + 100) : 0)));
      }
    }
  }
  snapshot() {
    const [a, b] = this.p, t = this.tri, n = this.noi, d = this.dmc, hit = d.hit; d.hit = null;
    return {
      p: [a, b].map(q => ({ t: q.t, vol: q.level, duty: q.env.reg >> 6 })),
      tri: { t: t.t, on: !!(t.len && t.lin && t.t >= 2) },
      noi: { per: n.reg & 15, short: n.reg >> 7, vol: n.len ? n.env.vol : 0 },
      dmc: { on: !!d.left, rate: d.reg & 15, loop: d.reg >> 6 & 1, hit, addr: d.addr, len: d.len },
    };
  }
}
