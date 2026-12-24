// NES-tillstånd -> "rader": vad varje SID-stämma ska spela en viss bildruta.
// Här ligger allt musikaliskt (balans, trummor, anslag) plus effekttabellerna.
// Spelas av translator.js i webbläsaren och av player6502.js på C64.
//
// Rad = 5 stämmor (puls 1, puls 2, bas, brus, sampling) om { f, lvl, aux, on }
//   f   SID-frekvens (0 när lvl = 0),  lvl 0..15
//   aux puls: NES pulsbredd 0..3. Bas: 0 triangel (eller fx-bas), 1 sampelbas (puls).
//       Slagverk: 0 brus, 1 fyrkant, 2 smal puls, 3 triangel
//       Sampling: aux 1 = spelar, f = numret i Arranger.digis, lvl = NES-takten 0..15, on = börja om
//   on  1 = nytt anslag (startar om filtersvepet, och på bas/slagverk även envelopen)
import { NES_CLOCK, NOISE_PERIOD } from './apu.js';
import { SID_CLOCK, cutoffReg } from './sid.js';
import { classify, bitRate, toDigi, tier, digiPeriod } from './dpcm.js';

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
const HZ = cutoffReg;
const sweep = (hi, lo, tau) => Array.from({ length: 64 }, (_, i) => HZ(lo + (hi - lo) * Math.exp(-i / tau)));

// Översätter "SID-känsla" 0..1 + av/på per effekt till tabeller som även C64-spelaren använder.
// samples: låten har samplingar. Då måste filtret på chip 2 vara urkopplat, för 6581 vänder den
// filtrerade signalen, och rösternas grundnivåer (som samplingarna ritas med) skulle ta ut varandra.
export function buildFx(o = FX_OFF, samples = false) {
  const s = Math.max(0, Math.min(1, o.amount || 0)), bass = o.bass && s > 0, lead = o.lead && s > 0 && !(samples && o.digi !== false);
  return {
    digi: o.digi !== false, drums: o.drums && s > 0, bass, lead,
    pw: Array.from({ length: 128 }, (_, i) => o.pwm ? Math.round((1 - Math.cos(i * Math.PI / 64)) / 2 * 0x580 * s) : 0),
    bassLevel: bass ? 12 : 15,
    sweep: [bass ? sweep(500 + 2700 * s, 400 - 80 * s, 8) : null, lead ? sweep(11000 - 4000 * s, 7000 - 5200 * s, 14) : null],
    // $D417: resonans och vilka röster som går genom filtret. $D418: lågpass + full volym.
    route: [bass ? Math.round(4 + 9 * s) << 4 | 4 : 0, lead ? Math.round(2 + 8 * s) << 4 | 3 : 0],
    modeVol: [bass ? 0x1f : 0x0f, lead ? 0x1f : 0x0f],
  };
}

const SMP_G = 0.7; // samplingens styrka (DAC-steg, effektivvärde) -> SID-nivå, satt så att balansen mot pulserna blir som på NES
const SNARE = [0, 190, 130]; // Hz i bildruta 1 och 2 av ett hårt slag, sedan brus igen
export class Arranger {
  constructor(fx, frameSecs = 1 / 60) {
    this.kinds = new Map(); this.digi = -1; this.digis = []; this.digiAt = new Map(); this.smp = null; this.pos = 0; this.age = 0; this.kind = ''; this.triAge = 99; this.triWas = false; this.frameSecs = frameSecs;
    this.fx = fx; this.last = [0, 1, 2].map(() => ({ f: 0, lvl: 0, held: 0 })); this.hit = 9; this.nv = 0; }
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
    // Två röster ska räcka till fyra källor: triangel, brus, sampelbas och sampeltrumma.
    const digi = this.fx.digi ? this.digital(s.dmc) : rest, smp = this.fx.digi ? null : this.sampler(s.dmc);
    // Basrösten: sampelbas går före triangeln.
    let tf = s.tri.on ? triFreq(s.tri.t) : 0;
    if (this.fx.bass) tf = Math.min(0xffff, tf + (tf >> 8)); // 7 cent isär: unisont med en puls släcker de annars ut varandra
    this.triAge = tf ? (this.triWas ? this.triAge + 1 : 0) : 99; this.triWas = !!tf;
    if (smp && smp.bass) { this.last[2] = { f: 0, lvl: 0, held: 0 }; r.push(smp.row); }
    else { const bl = tf ? this.fx.bassLevel : 0, on = this.onset(2, tf, bl); r.push(bl ? { f: tf, lvl: bl, aux: 0, on } : rest); }
    // Slagverksrösten: sampeltrumma, undanträngd triangel (i anslaget eller när bruset är tyst), brus.
    const n = s.noi, lvl = noiseLevel(n), metal = n.short ? NES_CLOCK / NOISE_PERIOD[n.per] / 93 : 0;
    if (n.vol >= 10 && n.vol >= this.nv + 4) this.hit = 0; else this.hit++;
    this.nv = n.vol;
    if (smp && !smp.bass) r.push(smp.row);
    else if (smp && tf && (this.triAge < 3 || !lvl)) r.push({ f: tf, lvl: 15, aux: 3, on: this.triAge === 0 ? 1 : 0 });
    else if (!lvl) r.push(rest);
    else if (metal >= 30) r.push({ f: sidFreq(metal), lvl, aux: 2, on: 0 }); // 93-stegsbruset är egentligen en ton
    else if (this.fx.drums && !n.short && SNARE[this.hit]) r.push({ f: sidFreq(SNARE[this.hit]), lvl, aux: 1, on: 0 });
    else r.push({ f: NOISE_F[n.per], lvl, aux: 0, on: 0 });
    r.push(digi); return r;
  }
  // Äkta sampling: volymregistret på chip 2 ritar vågformen, se toDigi.
  digital(d) {
    const rest = { f: 0, lvl: 0, aux: 0, on: 0 }; this.kind = '';
    let on = 0;
    if (d.hit) {
      const b = d.hit.bytes; let sum = d.hit.addr * 31 + b.length; for (let i = 0; i < b.length; i += 7) sum = (sum * 33 + b[i]) >>> 0;
      const key = sum + ':' + tier(d.rate);
      if (!this.digiAt.has(key)) { const g = toDigi(b, d.rate); this.digiAt.set(key, g ? this.digis.push(g) - 1 : -1); }
      this.digi = this.digiAt.get(key); this.pos = 0; on = 1;
    }
    if (this.digi < 0) return rest;
    const g = this.digis[this.digi]; this.kind = 'sampling';
    if (this.pos >= g.n) { if (d.on && d.loop) { this.pos = 0; on = 1; } else { this.digi = -1; this.kind = ''; return rest; } }
    else if (!on && !d.on && g.n - this.pos > 2 * this.frameSecs * SID_CLOCK / digiPeriod(d.rate)) { this.digi = -1; this.kind = ''; return rest; } // avbruten av spelet
    this.pos += this.frameSecs * SID_CLOCK / digiPeriod(d.rate);
    return { f: this.digi, lvl: d.rate, aux: 1, on, data: g.data };
  }
  // Knappen Samplingar av: samplingar (DPCM) ersätts med SID-ljud. Ger { bass, row } eller null när inget sampel hörs.
  sampler(d) {
    if (d.hit) {
      const b = d.hit.bytes; let sum = d.hit.addr * 31 + b.length; for (let i = 0; i < b.length; i += 7) sum = (sum * 33 + b[i]) >>> 0;
      if (!this.kinds.has(sum)) this.kinds.set(sum, classify(b, d.rate));
      this.smp = this.kinds.get(sum); this.pos = 0; this.age = 0;
    } else this.age++;
    const k = this.smp; this.kind = ''; if (!k) return null;
    const q = this.pos / k.n * 4; this.pos += bitRate(d.rate) * this.frameSecs; // var i ljudet är vi? (fjärdedelar)
    if (k.kind === 'bas') {
      if (!d.on) { this.smp = null; return null; }
      const x = Math.min(3, Math.max(0, q % 4 - 0.5)), i = Math.floor(x), e = k.e[i] + (k.e[Math.min(3, i + 1)] - k.e[i]) * (x - i);
      this.kind = 'bas'; return { bass: true, row: { f: sidFreq(bitRate(d.rate) / k.lag), lvl: Math.max(1, Math.min(15, Math.round(e * SMP_G))), aux: 1, on: d.hit ? 1 : 0 } };
    }
    const a = this.age, len = Math.max(k.kind === 'kagge' ? 4 : k.kind === 'hög' ? 3 : 6, Math.min(20, Math.round(k.secs / this.frameSecs)));
    if (a >= len) { this.smp = null; return null; }
    this.kind = k.kind;
    const top = Math.max(...k.e), loud = Math.min(15, Math.max(6, Math.round(top * SMP_G * 1.5))), fade = Math.max(1, Math.round(loud * Math.min(1, 1.25 * (1 - a / len)))), on = a === 0 ? 1 : 0;
    const noise = (per, lvl) => ({ f: NOISE_F[per], lvl, aux: 0, on }), tone = (hz, aux, lvl) => ({ f: sidFreq(hz), lvl, aux, on });
    let row;
    if (k.kind === 'kagge') row = a === 0 ? noise(9, loud) : tone([0, 150, 95, 65][a] || 50, 1, a < 3 ? loud : fade);
    else if (k.kind === 'virvel') row = a === 1 ? tone(k.p0, 1, loud) : noise(a ? 5 : 4, a < 2 ? loud : fade);
    else if (k.kind === 'puka') row = tone(k.p1 + (k.p0 * 1.15 - k.p1) * (1 - a / len) ** 2, top >= 18 ? 1 : 3, top >= 18 ? fade : a < 2 ? 15 : Math.max(2, Math.round(15 * (1 - a / len)))); // triangeln är svag på SID: starka pukor blir fyrkant
    else row = tone(k.p0, 1, fade);
    return { bass: false, row };
  }
}
