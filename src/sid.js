// SID 6581, egen implementation: oscillatorer, brus-LFSR och envelope-generator
// räknas cykel för cykel (inklusive ADSR-buggen). Filtret är en linjär modell av
// 6581 (brytfrekvensens krokiga kurva, men inte distorsionen) som räknas var femte cykel. Kombinerade
// vågformer, synk och ringmodulering saknas.
import { Resampler, HighPass } from './resampler.js';

export const SID_CLOCK = 985248; // PAL
// 6581: den punkt i vågen där en röst inte ger någon utsignal ligger långt under mitten (0x800),
// och varje röst har dessutom en konstant grundnivå, även när den är tyst. Den gör att
// volymregistret kan spela samplingar utan att någon röst används. Värdena är reSID:s.
export const ZERO = 0x380, VOICE_DC = 0x800 * 0xff;
// Filtrets brytfrekvens: registervärde (11 bitar) -> Hz
const CURVE = [[0, 220], [128, 230], [256, 250], [384, 300], [512, 420], [640, 780], [768, 1600], [832, 2300], [896, 3200], [960, 4300], [992, 5000], [1023, 6000], [1024, 4600], [1056, 5300], [1088, 6000], [1120, 6600], [1152, 7200], [1280, 9500], [1408, 12000], [1536, 14500], [1664, 16000], [1792, 17100], [1920, 17700], [2047, 18000]];
export function cutoffHz(fc) { let i = 1; while (i < CURVE.length - 1 && CURVE[i][0] < fc) i++; const [a, x] = CURVE[i - 1], [b, y] = CURVE[i]; return x + (y - x) * (fc - a) / (b - a); }
export function cutoffReg(hz) { let best = 0, d = 1e9; for (let r = 0; r < 256; r++) { const e = Math.abs(Math.log(cutoffHz(r << 3) / hz)); if (e < d) { d = e; best = r; } } return best; } // övre 8 bitarna
const RATE = [9, 32, 63, 95, 149, 220, 267, 313, 392, 977, 1954, 3126, 3907, 11720, 19532, 31251];
const DECIM = 5;
const ATT = 0, DEC = 1, REL = 2;

class Voice {
  constructor() {
    this.f = 0; this.pw = 0; this.ctl = 0; this.ad = 0; this.sr = 0;
    this.acc = 0; this.lfsr = 0x7ffff8; this.env = 0; this.st = REL; this.rc = 0; this.ec = 0; this.hold = true; this.period = 9;
  }
  write(r, v) {
    switch (r) {
      case 0: this.f = this.f & 0xff00 | v; break;
      case 1: this.f = this.f & 0xff | v << 8; break;
      case 2: this.pw = this.pw & 0xf00 | v; break;
      case 3: this.pw = this.pw & 0xff | (v & 15) << 8; break;
      case 4: {
        const g = v & 1, was = this.ctl & 1; this.ctl = v;
        if (g && !was) { this.st = ATT; this.hold = false; } else if (!g && was) this.st = REL;
        break;
      }
      case 5: this.ad = v; break;
      case 6: this.sr = v; break;
    }
    this.period = RATE[this.st === ATT ? this.ad >> 4 : this.st === DEC ? this.ad & 15 : this.sr & 15];
  }
  clock() {
    if (this.ctl & 8) this.acc = 0;
    else if (this.f) {
      const p = this.acc, a = this.acc = p + this.f & 0xffffff;
      if (a & 0x80000 && !(p & 0x80000)) this.lfsr = (this.lfsr << 1 | (this.lfsr >> 22 ^ this.lfsr >> 17) & 1) & 0x7fffff;
    }
    if (++this.rc & 0x8000) this.rc = 1;
    if (this.rc !== this.period) return;
    this.rc = 0;
    if (this.st === ATT) {
      this.ec = 0; this.env = this.env + 1 & 255;
      if (this.env === 255) { this.st = DEC; this.period = RATE[this.ad & 15]; }
      return;
    }
    const e = this.env, div = e > 93 ? 1 : e > 54 ? 2 : e > 26 ? 4 : e > 14 ? 8 : e > 6 ? 16 : 30;
    if (++this.ec < div) return;
    this.ec = 0;
    if (this.hold) return;
    if (this.st === DEC && e === (this.sr >> 4) * 17) return;
    this.env = e - 1 & 255; if (this.env === 0) this.hold = true;
  }
  wave() { // 0..4095 minus ZERO
    switch (this.ctl >> 4) {
      case 1: return ((this.acc & 0x800000 ? ~this.acc : this.acc) >> 11 & 0xfff) - ZERO;
      case 2: return (this.acc >> 12) - ZERO;
      case 4: return this.ctl & 8 || this.acc >> 12 >= this.pw ? 4095 - ZERO : -ZERO;
      case 8: {
        const s = this.lfsr;
        return ((s >> 20 & 1) << 11 | (s >> 18 & 1) << 10 | (s >> 14 & 1) << 9 | (s >> 11 & 1) << 8 | (s >> 9 & 1) << 7 | (s >> 5 & 1) << 6 | (s >> 2 & 1) << 5 | (s & 1) << 4) - ZERO;
      }
      default: return 0;
    }
  }
}

export class SidChip {
  constructor(outRate) {
    this.v = [new Voice(), new Voice(), new Voice()]; this.vol = 15;
    this.fc = 0; this.route = 0; this.res = 0; this.mode = 0; this.lp = 0; this.bp = 0; this.dry = 0; this.coef();
    this.rs = new Resampler(SID_CLOCK / DECIM, outRate); this.hp = new HighPass(16, SID_CLOCK / DECIM); this.top = new HighPass(16000, SID_CLOCK / DECIM); // C64:ans utgångssteg
    this.hp.lp = 3 * VOICE_DC * DECIM * 15 * SCALE; // som om chippet redan varit på en stund, annars börjar varje låt med en smäll
    this.sum = 0; this.n = 0;
  }
  write(r, v) { if (r < 21) this.v[Math.floor(r / 7)].write(r % 7, v); else if (r === 0x18) { this.vol = v & 15; this.mode = v >> 4; }
    else if (r === 0x15) { this.fc = this.fc & 0x7f8 | v & 7; this.coef(); }
    else if (r === 0x16) { this.fc = this.fc & 7 | v << 3; this.coef(); }
    else if (r === 0x17) { this.route = v & 7; this.res = v >> 4; this.coef(); }
  }
  coef() {
    const g = this.g = Math.tan(Math.PI * cutoffHz(this.fc) * DECIM / SID_CLOCK), k = this.kq = 1 / (0.707 + this.res / 15);
    this.h = 1 / (1 + g * (g + k));
  }
  filter(x) { // trapetsintegrerat tillståndsfilter
    const { g, kq, h } = this, hp = (x - (g + kq) * this.bp - this.lp) * h, b = g * hp + this.bp, l = g * b + this.lp;
    this.bp = g * hp + b; this.lp = g * b + l;
    const m = this.mode; return (m & 1 ? l : 0) + (m & 2 ? b : 0) + (m & 4 ? hp : 0);
  }
  run(cycles) {
    const [a, b, c] = this.v, r = this.route, off3 = this.mode & 8;
    for (let i = 0; i < cycles; i++) {
      a.clock(); b.clock(); c.clock();
      const x = VOICE_DC + (a.env ? a.wave() * a.env : 0), y = VOICE_DC + (b.env ? b.wave() * b.env : 0), z = VOICE_DC + (c.env ? c.wave() * c.env : 0);
      if (r & 1) this.sum += x; else this.dry += x;
      if (r & 2) this.sum += y; else this.dry += y;
      if (r & 4) this.sum += z; else if (!off3) this.dry += z;
      if (++this.n === DECIM) { this.top.run(this.hp.run((this.dry + this.filter(this.sum)) * this.vol * SCALE)); this.rs.push(this.top.lp); this.sum = this.dry = 0; this.n = 0; }
    }
  }
}
// En pulskanal på full volym ger ungefär samma nivå som i NES-referensen.
const SCALE = 0.113 / (4096 * 255 * 15 * DECIM);
