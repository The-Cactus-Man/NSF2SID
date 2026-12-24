// Fönstrad sinc: från hög, ev. icke heltalsmässig, takt ner till ljudkortets takt.
export class Resampler {
  constructor(inRate, outRate, taps = 128) {
    this.taps = taps; this.step = inRate / outRate; this.pos = 0; this.w = 0; this.count = 0;
    this.buf = new Float32Array(taps * 2);
    this.PH = 64;
    const fc = Math.min(19000, outRate * 0.43) / inRate, k = this.k = [];
    for (let p = 0; p <= this.PH; p++) {
      const h = new Float32Array(taps); let sum = 0;
      for (let i = 0; i < taps; i++) {
        const x = i - taps / 2 + p / this.PH, u = (i + p / this.PH) / taps;
        const win = u >= 1 ? 0 : 0.42 - 0.5 * Math.cos(2 * Math.PI * u) + 0.08 * Math.cos(4 * Math.PI * u);
        h[i] = win * (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)); sum += h[i];
      }
      for (let i = 0; i < taps; i++) h[i] /= sum;
      k.push(h);
    }
    this.out = [];
  }
  push(v) {
    const n = this.taps, b = this.buf;
    b[this.w] = b[this.w + n] = v; this.w = (this.w + 1) % n;
    this.pos -= 1;
    while (this.pos < 0) {
      // -pos = hur långt efter önskad tidpunkt senaste provet ligger (0..1)
      const h = this.k[Math.min(this.PH, Math.round(-this.pos * this.PH))];
      let s = 0; for (let i = 0, j = this.w; i < n; i++, j++) s += b[j] * h[i];
      this.out.push(s); this.pos += this.step;
    }
  }
}
export class HighPass { // likspänningsspärr, som i maskinernas utgångssteg
  constructor(fc, rate) { this.a = 1 - Math.exp(-2 * Math.PI * fc / rate); this.lp = 0; }
  run(x) { this.lp += (x - this.lp) * this.a; return x - this.lp; }
}
