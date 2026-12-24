// Rader från arranger.js -> tidsatta SID-skrivningar.
//
// Volymproblemet: SID:s envelope kan sänkas till en ny nivå när som helst
// (skriv lägre sustain) men bara höjas via en ny attack, som alltid går upp
// till 255 först. Det hörs som ett knäpp. Med två röster per pulskanal löses det
// så här ("tyst förberedelse"):
//   * Den lediga rösten står parkerad: sågtand med frekvens 0 och ackumulatorn
//     exakt i vågens tysta punkt ($9E0 på 8580), dvs. utsignal 0 oavsett envelope.
//   * En bildruta före en höjning gatas den om till den nya nivån. Toppen till
//     255 blir ohörbar.
//   * Vid höjningen byter rösterna plats i det ögonblick den gamla röstens
//     ackumulator passerar samma punkt, så att vågen fortsätter utan fashopp.
// A, D och R är alltid 0 (9 cykler per steg), vilket också undviker ADSR-buggen.
//
// player6502.js gör samma sak på C64. Ändras logiken här måste den ändras där.
import { ZERO } from './sid.js';
import { DIGI_T } from './dpcm.js';
import { NOISE_F, noiseLevel, pulseFreq, triFreq, pulseLevel, buildFx } from './arranger.js';

export const MID = ZERO << 12, PARK = 161, PARK_F = Math.ceil(MID / PARK); // tysta punkten, och cykler dit från noll med frekvens PARK_F (hamnar högst 1/4096 fel)
const FULL = 0x1000000;
export const PW = [0x200, 0x400, 0x800, 0xc00], NOISE_PW = [0x800, 0x800, 0x200, 0], NOISE_WAVE = [0x80, 0x40, 0x40, 0x10], BASS_PW = [0x800, 0x400], LFO_STEP = [0x01b0, 0x0140];
export const MAX_WAIT = 7000;
const PULSE = 0x40, SAW = 0x20, TRI = 0x10, NOISE = 0x80, GATE = 1, TEST = 8;

class SidVoice { // skriver bara register som ändrats
  constructor(out, chip, n) { this.out = out; this.chip = chip; this.base = n * 7; this.r = new Array(7).fill(-1); }
  set(t, reg, v) { if (this.r[reg] !== v) { this.r[reg] = v; this.out.push({ t, chip: this.chip, reg: this.base + reg, v }); } }
  freq(t, f) { this.set(t, 0, f & 255); this.set(t, 1, f >> 8); }
  pw(t, p) { this.set(t, 2, p & 255); this.set(t, 3, p >> 8); }
  ctl(t, c) { this.set(t, 4, c); }
  sr(t, s) { this.set(t, 5, 0); this.set(t, 6, s << 4); }
}

class PairedPulse {
  constructor(v0, v1) { this.a = v0; this.b = v1; this.level = 0; this.f = 0; this.acc = 0; this.at = 0; this.first = true; this.prepared = 0; }
  park(v, t) { // nollställ ackumulatorn och kör den till mitten
    v.pw(t, 0); v.freq(t, PARK_F); v.ctl(t, PULSE | TEST); v.ctl(t + 8, PULSE);
    v.freq(t + 8 + PARK, 0); v.ctl(t + 8 + PARK, SAW);
  }
  phase(t) { return (this.acc + this.f * (t - this.at)) % FULL; }
  tune(t, f) { this.acc = this.phase(t); this.at = t; this.f = f; this.a.freq(t, f); }
  frame(T, cur, next, pw) {
    let ready = T;
    if (this.first) { this.first = false; this.park(this.a, T); this.park(this.b, T); this.acc = MID; this.at = T + 8 + PARK; ready = T + 44 + PARK; }
    // Utan förberedd reservröst (låtstart, byte av läge) kommer höjningen en bildruta senare.
    const v = cur.lvl > this.level && this.prepared !== cur.lvl ? this.level : cur.lvl;
    this.prepared = 0;
    const f = v ? cur.f : this.f;
    if (v > this.level) {
      let t = ready, clean = true;
      if (this.level) {
        if (f !== this.f) this.tune(t, f);
        const dt = Math.ceil(((MID - this.phase(t) + FULL) % FULL) / this.f);
        if (dt < MAX_WAIT) { t += dt; clean = false; }
      }
      const old = this.a; this.a = this.b; this.b = old;
      this.a.pw(t, pw); this.a.freq(t, f); this.a.ctl(t, PULSE | GATE);
      this.f = f; this.acc = MID; this.at = t;
      if (clean) { this.park(old, t); ready = t + 44 + PARK; }
      else { old.freq(t, 0); old.ctl(t, SAW); ready = t + 20; }
    } else {
      if (f !== this.f) this.tune(ready, f);
      if (v) this.a.pw(ready, pw);
      if (v < this.level) this.a.sr(ready, v);
    }
    this.level = v;
    if (next.lvl > v) { this.prepared = next.lvl; this.b.ctl(ready, SAW); this.b.sr(ready, next.lvl); this.b.ctl(ready + 12, SAW | GATE); }
  }
}

class SingleVoice { // en röst: höjning = ny attack, med kort topp
  constructor(v) { this.v = v; this.level = 0; this.wave = 0; }
  play(T, wave, f, pw, level, step = 1, on = 0) {
    const v = this.v;
    if (!level) { if (this.level) { v.sr(T, 0); v.ctl(T, this.wave); } this.level = 0; return; }
    v.freq(T, f); if (pw >= 0) v.pw(T, pw);
    const up = on || level >= this.level + step || !this.level;
    if (up) { v.ctl(T, wave); v.sr(T, level); v.ctl(T + 12, wave | GATE); this.level = level; }
    else { v.ctl(T, wave | GATE); if (level < this.level) { v.sr(T, level); this.level = level; } }
    this.wave = wave;
  }
}

export class Translator {
  constructor(chips = 2, fx = buildFx()) {
    this.chips = chips; this.fx = fx; this.out = []; this.regs = []; this.bassHeld = 0; this.lastNoise = 0;
    this.digi = null; this.held = false; this.vol = 15; this.lfo = [0, 0]; this.env = [63, 63]; this.fhi = [0, 0];
    const v = (c, n) => new SidVoice(this.out, c, n);
    if (chips === 2) {
      // Chip 1: puls 1 (två röster) + bas. Chip 2: puls 2 (två röster) + brus.
      this.pulse = [new PairedPulse(v(0, 0), v(0, 1)), new PairedPulse(v(1, 0), v(1, 1))];
      this.tri = new SingleVoice(v(0, 2)); this.noi = new SingleVoice(v(1, 2));
    } else {
      this.pulse = [new SingleVoice(v(0, 0)), new SingleVoice(v(0, 1))];
      this.tri = new SingleVoice(v(0, 2));
    }
  }
  global(t, chip, reg, v) { const k = chip * 32 + reg; if (this.regs[k] !== v) { this.regs[k] = v; this.out.push({ t, chip, reg, v }); } }
  // T = bildrutans starttid i SID-cykler. Returnerar skrivningar i tidsordning.
  frame(T, cur, next, end) {
    this.out.length = 0;
    if (this.chips === 2) this.dual(T, cur.row, next.row, end); else this.single(T, cur);
    return this.out.sort((a, b) => a.t - b.t); // stabil: samma tid behåller ordningen
  }
  dual(T, cur, next, end) {
    const fx = this.fx, off = [0, 1].map(i => fx.pw[(this.lfo[i] = this.lfo[i] + LFO_STEP[i] & 0xffff) >> 9]);
    for (let c = 0; c < 2; c++) {
      if (!c || !this.digi && cur[3].aux !== 4) this.global(T, c, 0x18, fx.modeVol[c]); this.global(T, c, 0x17, fx.route[c]);
      const x = cur[c ? 1 : 2]; // bas på chip 1, puls 2 på chip 2
      if (x.on) this.env[c] = 0; else if (this.env[c] < 63) this.env[c]++;
      if (x.lvl) this.fhi[c] = x.f >> 8;
      if (fx.sweep[c]) { this.global(T, c, 0x15, 0); this.global(T, c, 0x16, Math.min(255, fx.sweep[c][this.env[c]] + this.fhi[c])); }
    }
    for (let i = 0; i < 2; i++) this.pulse[i].frame(T, cur[i], next[i], PW[cur[i].aux] + off[i] & 0xfff);
    const b = cur[2], n = cur[3];
    this.tri.play(T, b.aux || fx.bass ? PULSE : TRI, b.f, BASS_PW[b.aux] + off[0], b.lvl, 1, b.on);
    if (n.aux === 4) this.sample(T, n, end);
    else {
      // Efter en sampling glider volymen upp igen. Rösten ligger kvar tills bruset behöver den: att släppa den hörs som en duns.
      if (this.digi) { this.vol = Math.min(15, this.vol + 1); this.global(T, 1, 0x18, fx.modeVol[1] & 0xf0 | this.vol); if (this.vol === 15) this.digi = null; }
      if (!n.lvl && this.held) return; this.held = false;
      this.noi.play(T, NOISE_WAVE[n.aux], n.f, NOISE_PW[n.aux], n.lvl, 2, n.on); }
  }
  sample(T, n, end) { // äkta sampling: rösten står still på vågens lägsta punkt, volymen ritar
    const v = this.noi.v;
    if (n.on) {
      if (!this.held) { v.freq(T, 0); v.ctl(T, SAW | TEST); v.sr(T, 15); v.ctl(T + 12, SAW | GATE); this.noi.level = 15; this.noi.wave = SAW; }
      this.held = true; this.vol = 12; this.digi = { data: n.data, i: 0, t: T };
    }
    const d = this.digi; if (!d) return;
    for (; d.t < end; d.t += DIGI_T) this.global(d.t, 1, 0x18, this.fx.modeVol[1] & 0xf0 | d.data[Math.min(d.i++, d.data.length - 1)]);
  }
  single(T, s) { // jämförelseläge med en SID, utan effekter
    this.global(T, 0, 0x18, 15);
    s.p.forEach((p, i) => this.pulse[i].play(T, PULSE, p.vol ? pulseFreq(p.t) : 0, PW[p.duty], pulseLevel(p.vol), 2));
    // Trummor får avbryta basen i två bildrutor, sedan tar basen över igen.
    const nl = noiseLevel(s.noi), nf = NOISE_F[s.noi.per], tl = s.tri.on ? 15 : 0;
    if (nl >= this.lastNoise + 3) this.bassHeld = 2;
    if (nl && (this.bassHeld > 0 || !tl)) this.tri.play(T, NOISE, nf, -1, nl, 2);
    else this.tri.play(T, TRI, tl ? triFreq(s.tri.t) : 0, -1, tl);
    if (this.bassHeld) this.bassHeld--;
    this.lastNoise = nl;
  }
}
