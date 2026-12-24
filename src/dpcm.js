// Analys av DPCM-samplingar (NES deltamodulerade ljud).
import { NES_CLOCK, DMC_PERIOD } from './apu.js';

export function decode(bytes) { // 1 bit = ett steg upp eller ner; börjar i mitten
  const out = new Float32Array(bytes.length * 8); let v = 64, i = 0;
  for (const b of bytes) for (let k = 0; k < 8; k++) { if (b >> k & 1) { if (v <= 125) v += 2; } else if (v >= 2) v -= 2; out[i++] = v; }
  return out;
}
// Mått oberoende av uppspelningstakten: period i sampel, periodicitet 0..1, energiförlopp.
export function measure(bytes) {
  const x = decode(bytes), n = x.length, W = Math.min(n, 2048);
  // ta bort likspänning och långsam drift
  const y = new Float32Array(n); let lp = x[0]; for (let i = 0; i < n; i++) { lp += (x[i] - lp) * 0.004; y[i] = x[i] - lp; }
  const seg = (a, len) => { // autokorrelation i ett fönster
    let best = 0, lag = 0; const max = Math.min(1200, len >> 1), r = new Float32Array(max + 2);
    for (let l = 16; l <= max; l++) { let s = 0, e = 1e-9; for (let i = a; i < a + len - l; i++) { s += y[i] * y[i + l]; e += y[i] * y[i] + y[i + l] * y[i + l]; } r[l] = 2 * s / e; if (r[l] > best) best = r[l]; }
    let neg = false; for (let l = 16; l < max; l++) { if (r[l] < 0.2 * best) neg = true; if (neg && r[l] > best * 0.92 && r[l] >= r[l - 1] && r[l] >= r[l + 1]) { lag = l; break; } }
    return { r: best, lag };
  };
  const rms = (a, len) => { let s = 0; for (let i = a; i < a + len; i++) s += y[i] * y[i]; return Math.sqrt(s / len); };
  const q = n >> 2, e = [0, 1, 2, 3].map(k => rms(k * q, q)), parts = [];
  for (let k = 0; k < 4 && n >= 256; k++) { const len = Math.min(W, Math.max(256, n >> 1)); parts.push(seg(Math.floor((n - len) * k / 3), len)); }
  let flips = 0; for (let i = 2; i < n; i++) if ((x[i] - x[i - 1]) * (x[i - 1] - x[i - 2]) < 0) flips++;
  let zc = 0; for (let i = 1; i < n; i++) if (y[i] >= 0 !== y[i - 1] >= 0) zc++;
  return { n, e, parts, flips: flips / n, zc: zc / n, peak: Math.max(...e) };
}
export const bitRate = rate => NES_CLOCK / DMC_PERIOD[rate & 15];

// Vad är det för ljud? Gränserna är satta efter mätning av 170 spel med samplingar.
//   bas   samma period genom hela ljudet: spelas som ton, höjden följer takten
//   puka  tonande trumma, faller från p0 till p1 (Hz)
//   hög   ljus ton (koklocka, trästav)
//   kagge kort eller mörk utan tonhöjd,  virvel  brusig
export function classify(bytes, rate) {
  const br = bitRate(rate), n = bytes.length * 8; if (n < 384) return null; // enstaka byte används för att nollställa DAC:en
  const m = measure(bytes), secs = n / br, zc = m.zc * br / 2, P = m.parts, base = { n, e: m.e, kind: '', secs };
  if (m.peak < 1.5) return null;
  if (P.length === 4) {
    const [, b, c] = P;
    if (b.lag && c.lag && b.r >= 0.84 && c.r >= 0.8 && Math.abs(b.lag / c.lag - 1) < 0.04 && n / b.lag >= 12 && secs >= 0.2) return { ...base, kind: 'bas', lag: (b.lag + c.lag) / 2 };
  }
  const hz = P.map(p => p.lag && p.r >= 0.55 ? br / p.lag : 0), hi = hz.filter(h => h > 600), mid = hz.filter(h => h >= 90 && h <= 600);
  if (hi.length >= 3) return { ...base, kind: 'hög', p0: hi[0], p1: hi[0] };
  const p0 = mid[0], p1 = mid[mid.length - 1];
  if (mid.length >= 2 && (zc < 900 || p0 >= 230 && zc < 1800)) return { ...base, kind: 'puka', p0: Math.max(p0, p1), p1: Math.min(p0, p1) };
  if (zc >= 1300 || mid.length >= 2) return { ...base, kind: 'virvel', p0: Math.min(220, Math.max(140, p0 || 180)) };
  return { ...base, kind: 'kagge' };
}

// ---- Samplingar via volymregistret ($D418) på chip 2.
// På 6581 ger de tre rösterna en konstant grundnivå, så volymens 4 bitar kan rita vågformen
// utan att någon röst går åt. Puls 2 och bruset går genom samma volym, så viloläget hålls så
// högt som samplingen tillåter. Varje punkt är ett fast antal NES-bitar; tonhöjden kommer av
// hur ofta punkterna spelas, precis som på NES. Samma data räcker alltså till många toner.
const CLK = 985248 / NES_CLOCK;
export const tier = rate => rate >= 14 ? 6 : 4;                                        // bitar per punkt
export const digiPeriod = rate => Math.round(tier(rate) * DMC_PERIOD[rate & 15] * CLK); // SID-cykler per punkt, minst 178
const DIGI_G = 0.24;                                      // volymsteg per DAC-steg: samma styrka mot pulserna som på NES
const LIM = 10, LIM_A = 0.003, LIM_R = 0.012;             // limiter: tak i volymsteg, framförhållning och återgång i sekunder
export const DIGI_PAD = 110;                              // utfyllnad: spelaren stannar på hel bildruta
export function toDigi(bytes, rate) {
  const x = decode(bytes), step = tier(rate), n = Math.floor(x.length / step), pts = 985248 / digiPeriod(rate); if (bytes.length < 4) return null;
  const y = new Float64Array(n); let lp = x[0];
  for (let o = 0, i = 0; o < n; o++) { let sum = 0; for (let k = 0; k < step; k++, i++) { lp += (x[i] - lp) * 0.004; sum += x[i] - lp; } y[o] = sum / step; }
  // Limiter: samma styrka som på NES så långt fyra bitar räcker, bara topparna pressas ihop.
  const env = new Float64Array(n), up = Math.exp(-1 / (pts * LIM_A)), down = Math.exp(-1 / (pts * LIM_R)); let a = 0;
  for (let i = n - 1; i >= 0; i--) env[i] = a = Math.max(Math.abs(y[i]) * DIGI_G, a * up);
  a = 0; for (let i = 0; i < n; i++) { a = Math.max(env[i], a * down); y[i] *= DIGI_G * Math.min(1, LIM / Math.max(a, 1e-9)); }
  // Vilonivån: sjunker i förväg (20 ms) så att topparna får plats under 15, och stiger långsamt igen.
  const peak = new Float64Array(n), rise = Math.exp(-1 / (pts * 0.05)), look = Math.exp(-3 / (pts * 0.02)); let p = 0;
  for (let i = n - 1; i >= 0; i--) peak[i] = p = Math.max(y[i], p * look);
  p = 0; for (let i = 0; i < n; i++) peak[i] = p = Math.max(peak[i], p * rise);
  const out = new Uint8Array(n + DIGI_PAD); let e = 0, c = 15;
  for (let i = 0; i < out.length; i++) { // brusformad avrundning
    c = i < n ? Math.max(7, 15 - peak[i]) : c + (15 - c) * 0.06; const w = c + (i < n ? y[i] : 0) + e, q = Math.max(0, Math.min(15, Math.round(w)));
    e = Math.max(-0.5, Math.min(0.5, w - q)) * 0.7; out[i] = q;
  }
  return { data: out, n };
}
