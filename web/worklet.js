import { parseNsf } from '../src/nsf.js';
import { Engine } from '../src/engine.js';

const AHEAD = 4; // bildrutor i förväg, så att ljudtråden aldrig svälter
// Mjuk gräns för starka samplingar
const soft = x => { const m = Math.abs(x); return m < .8 ? x : Math.sign(x) * (.8 + .2 * Math.tanh((m - .8) / .2)); };
class Player extends AudioWorkletProcessor {
  constructor() {
    super();
    this.o = { src: 'sid', chips: 2, width: 0, mute: [0, 0, 0, 0, 0], fx: undefined, playing: false }; this.q = []; this.pos = 0; this.g = 0;
    this.port.onmessage = ({ data }) => {
      try {
        if (data.buf) this.nsf = parseNsf(data.buf);
        if (data.opt) {
          Object.assign(this.o, data.opt);
          if (this.e && data.opt.chips && data.opt.chips !== this.e.chips) this.e.setChips(data.opt.chips);
          if (this.e && data.opt.fx) this.e.setFx(data.opt.fx);
          if (this.e && data.opt.mute) this.e.setMute(data.opt.mute);
        }
        if (data.song !== undefined) {
          this.e = null; this.q = []; this.pos = 0;
          this.e = new Engine(this.nsf, data.song, { rate: sampleRate, chips: this.o.chips, fx: this.o.fx });
          this.e.setMute(this.o.mute);
        }
      } catch (e) { this.e = null; this.port.postMessage({ error: String(e.message || e) }); }
    };
  }
  process(_, [out]) {
    const L = out[0], R = out[1] || out[0], o = this.o, e = this.e;
    if (!e) return true;
    if (o.playing && this.q.length < AHEAD) this.q.push(e.frame());
    const goal = o.playing ? 1 : 0;
    if (!goal && this.g < .001) return true;
    for (let i = 0; i < L.length; i++) {
      let f = this.q[0]; if (!f) break;
      const [a, b] = f.sid, n = Math.min(a.length, f.nes.length, b ? b.length : 1e9);
      if (this.pos < n) {
        this.g += (goal - this.g) * .01;
        let l, r;
        if (o.src === 'nes') l = r = f.nes[this.pos] * 1.9;
        else if (b) { const w = o.width / 2, x = a[this.pos] * 3.8, y = b[this.pos] * 3.8; l = x * (.5 + w) + y * (.5 - w); r = x * (.5 - w) + y * (.5 + w); l *= 1.6; r *= 1.6; }
        else l = r = a[this.pos] * 3.8;
      l = soft(l); r = soft(r);
        L[i] = l * this.g; R[i] = r * this.g;
      }
      if (++this.pos >= n) { this.q.shift(); this.pos = 0; if ((this.k = (this.k | 0) + 1) & 1) this.port.postMessage({ state: { p: f.state.p, tri: f.state.tri, noi: f.state.noi, dmc: f.state.dmc.on, kind: f.state.kind } }); }
    }
    return true;
  }
}
registerProcessor('nsf2sid', Player);
