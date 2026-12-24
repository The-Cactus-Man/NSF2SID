// Binder ihop NSF-maskin, översättare och SID. Ger synkade bildrutor med både
// SID-ljud och NES-referens.
import { NsfMachine, usesSamples } from './nsf.js';
import { SidChip, SID_CLOCK } from './sid.js';
import { Translator } from './translator.js';
import { Arranger, buildFx } from './arranger.js';

export class Engine {
  constructor(nsf, song, { rate = 48000, chips = 2, log = null, fx } = {}) {
    this.rate = rate; this.nsf = nsf; this.log = log;
    this.nes = new NsfMachine(nsf, song, rate);
    this.mute = [0, 0, 0, 0, 0]; this.frames = 0;
    this.T = 0; this.tf = 0;
    this.arr = new Arranger(this.fx = buildFx(fx, this.samples = usesSamples(nsf, song)), nsf.speed / 1e6); this.setChips(chips);
    this.cur = this.advance(); this.next = this.advance();
  }
  setChips(n) { this.chips = n; this.tr = new Translator(n, this.fx); this.sid = Array.from({ length: n }, () => new SidChip(this.rate)); }
  setFx(o) { this.fx = this.arr.fx = this.tr.fx = buildFx(o, this.samples); }
  setMute(m) { this.mute = m; for (let i = 0; i < 5; i++) this.nes.apu.mute[i] = m[i]; }
  advance() {
    const s = this.nes.frame(), m = this.mute;
    s.audio = Float32Array.from(this.nes.apu.rs.out); this.nes.apu.rs.out.length = 0;
    s.p.forEach((p, i) => { if (m[i]) p.vol = 0; });
    if (m[2]) s.tri.on = false; if (m[3]) s.noi.vol = 0; if (m[4]) { s.dmc.on = false; s.dmc.hit = null; this.arr.smp = null; this.arr.digi = -1; }
    s.row = this.arr.row(s); s.kind = this.arr.kind; if (s.dmc.hit) s.dmc.hit = null;
    return s;
  }
  // En bildruta: { sid: [Float32Array per chip], nes: Float32Array, state }
  frame() {
    const total = SID_CLOCK * this.nsf.speed / 1e6 + this.tf, n = Math.floor(total); this.tf = total - n;
    const writes = this.tr.frame(this.T, this.cur, this.next, this.T + n), end = this.T + n;
    if (this.log) for (const w of writes) this.log({ ...w });
    let t = this.T;
    for (const w of writes) {
      if (w.t > end) throw new Error('SID-skrivning utanför bildrutan');
      if (w.t > t) { for (const s of this.sid) s.run(w.t - t); t = w.t; }
      this.sid[w.chip].write(w.reg, w.v);
    }
    for (const s of this.sid) s.run(end - t);
    this.T = end; this.frames++;
    const state = this.cur;
    const r = { state, nes: state.audio, sid: this.sid.map(s => { const a = Float32Array.from(s.rs.out); s.rs.out.length = 0; return a; }) };
    this.cur = this.next; this.next = this.advance();
    return r;
  }
}
