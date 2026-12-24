// NES-tillstånd -> "rader": vad varje SID-stämma ska spela en viss bildruta.
// Här ligger allt musikaliskt (balans, trummor, anslag) plus effekttabellerna.
// Spelas av translator.js i webbläsaren och av player6502.js på C64.
//
// Rad = 4 stämmor (puls 1, puls 2, bas, brus) om { f, lvl, aux, on }
//   f   SID-frekvens (0 när lvl = 0),  lvl 0..15
//   aux puls: NES pulsbredd 0..3. Brus: 0 brus, 1 fyrkant, 2 smal puls
//   on  1 = nytt anslag (startar om filtersvepet)
import { NES_CLOCK, NOISE_PERIOD } from './apu.js';
import { SID_CLOCK } from './sid.js';

export function sidFreq(hz) {
  if (!(hz > 0)) return 0;
  let f = hz * 0x1000000 / SID_CLOCK;
  while (f > 0xffff) f /= 2; // över SID:s tak (ca 3,8 kHz): en oktav ner
  return Math.round(f);
}
export const pulseFreq = t => sidFreq(NES_CLOCK / (16 * (t + 1)));
export const triFreq = t => sidFreq(NES_CLOCK / (32 * (t + 1)));
export const NOISE_F = NOISE_PERIOD.map(p => Math.min(0xffff, Math.round(NES_CLOCK / p * 0x100000 / SID_CLOCK)));
// De tre ljusaste bruslägena ligger över SID:s tak. Där hamnar mindre av NES-
// brusets energi i det hörbara området, så volymen sänks i motsvarande grad.
const NOISE_G = NOISE_PERIOD.map(p => Math.min(1, Math.sqrt(p / 29)));
// NES-mixern gör triangeln och bruset starkare än pulserna, men på SID har alla
// vågformer samma maxnivå. Pulserna sänks därför lite och bruset höjs.
const PULSE_G = 0.8, NOISE_MIX = 1.6;
export const pulseLevel = v => v ? Math.max(1, Math.round(v * PULSE_G)) : 0;
export const noiseLevel = n => n.vol ? Math.max(1, Math.min(15, Math.round(n.vol * NOISE_G[n.per] * NOISE_MIX))) : 0;

export const FX_OFF = { amount: 0, bass: true, lead: true, pwm: true, drums: true };
const HZ = hz => Math.max(0, Math.min(255, Math.round((hz - 30) / 48.8)));
const sweep = (hi, lo, tau) => Array.from({ length: 64 }, (_, i) => HZ(lo + (hi - lo) * Math.exp(-i / tau)));

// Översätter "SID-känsla" 0..1 + av/på per effekt till tabeller som även C64-spelaren använder.
export function buildFx(o = FX_OFF) {
  const s = Math.max(0, Math.min(1, o.amount || 0)), bass = o.bass && s > 0, lead = o.lead && s > 0;
  return {
    drums: o.drums && s > 0, bass, lead,
    pw: Array.from({ length: 128 }, (_, i) => o.pwm ? Math.round((1 - Math.cos(i * Math.PI / 64)) / 2 * 0x580 * s) : 0),
    bassLevel: bass ? 12 : 15,
    sweep: [bass ? sweep(500 + 2700 * s, 400 - 80 * s, 8) : null, lead ? sweep(11000 - 4000 * s, 7000 - 5200 * s, 14) : null],
    // $D417: resonans och vilka röster som går genom filtret. $D418: lågpass + full volym.
    route: [bass ? Math.round(4 + 9 * s) << 4 | 4 : 0, lead ? Math.round(2 + 8 * s) << 4 | 3 : 0],
    modeVol: [bass ? 0x1f : 0x0f, lead ? 0x1f : 0x0f],
  };
}

const SNARE = [0, 190, 130]; // Hz i bildruta 1 och 2 av ett hårt slag, sedan brus igen
export class Arranger {
  constructor(fx) { this.fx = fx; this.last = [0, 1, 2].map(() => ({ f: 0, lvl: 0, held: 0 })); this.hit = 9; this.nv = 0; }
  onset(i, f, lvl) { // nytt anslag: från tystnad, tydlig höjning eller tonbyte efter en hållen ton (inte arpeggio)
    const l = this.last[i], jump = l.f && f && Math.abs(Math.log2(f / l.f)) > 0.065;
    const on = lvl && (!l.lvl || lvl >= l.lvl + 3 || (jump && l.held >= 4)) ? 1 : 0;
    l.held = jump || !lvl || !l.lvl ? 0 : l.held + 1; l.f = f; l.lvl = lvl; return on;
  }
  row(s) {
    const rest = { f: 0, lvl: 0, aux: 0, on: 0 }, r = [];
    s.p.forEach((p, i) => {
      const lvl = pulseLevel(p.vol), f = lvl ? pulseFreq(p.t) : 0, on = this.onset(i, f, lvl);
      r.push(lvl ? { f, lvl, aux: p.duty, on } : rest);
    });
    let tf = s.tri.on ? triFreq(s.tri.t) : 0;
    if (this.fx.bass) tf = Math.min(0xffff, tf + (tf >> 8)); // 7 cent isär: unisont med en puls släcker de annars ut varandra
    const bl = tf ? this.fx.bassLevel : 0, bo = this.onset(2, tf, bl);
    r.push(bl ? { f: tf, lvl: bl, aux: 0, on: bo } : rest);
    const n = s.noi, lvl = noiseLevel(n), metal = n.short ? NES_CLOCK / NOISE_PERIOD[n.per] / 93 : 0;
    if (n.vol >= 10 && n.vol >= this.nv + 4) this.hit = 0; else this.hit++;
    this.nv = n.vol;
    if (!lvl) r.push(rest);
    else if (metal >= 30) r.push({ f: sidFreq(metal), lvl, aux: 2, on: 0 }); // 93-stegsbruset är egentligen en ton
    else if (this.fx.drums && !n.short && SNARE[this.hit]) r.push({ f: sidFreq(SNARE[this.hit]), lvl, aux: 1, on: 0 });
    else r.push({ f: NOISE_F[n.per], lvl, aux: 0, on: 0 });
    return r;
  }
}
