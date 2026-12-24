// node tools/vice.js <inspelning.wav> <del av filnamn> <låt> <sid 0..100>: ljud inspelat i VICE (vsid, stereo) mot spelarens.
import { readFileSync } from 'node:fs';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { Engine } from '../src/engine.js';
import { bands, corr } from './compare.js';
const [wav, ...rest] = process.argv.slice(2), fi = rest[0], [song, amt] = rest.slice(1).map(Number), b = readFileSync(wav), n = (b.length - 44) >> 2;
const V = [0, 1].map(c => Float32Array.from({ length: n }, (_, i) => b.readInt16LE(44 + i * 4 + c * 2) / 32768));
const nsf = parseNsf(readFileSync(findFile(fi))), e = new Engine(nsf, song - 1, { fx: { amount: amt / 100, bass: true, lead: true, pwm: true, drums: true } }), A = [[], []];
for (let i = 0; i < 1000; i++) e.frame().sid.forEach((a, c) => { for (const x of a) A[c].push(x); });
const FLOOR = -25; // dB: under detta mäts bara VICE brusgolv
const H = 240, env = a => { const r = []; for (let o = 0; o + H <= a.length; o += H) { let s = 0; for (let i = 0; i < H; i++) s += a[o + i] ** 2; r.push(Math.sqrt(s / H)); } return r; };
const ea = env(A[0]).slice(0, 2400), ev = env(V[0]); let best = -2, lag = 0; // VICE behöver tid för att starta: leta upp början
for (let l = 0; l < 60; l++) { const c = corr(ea.slice(40), ev.slice(l + 40, l + 2400)); if (c > best) { best = c; lag = l; } }
if (process.env.START) lag = Math.round(process.env.START * 48000 / H); // START=0.03: lås början när låten är så upprepad att sökningen tar fel
let fine = lag * H, bf = -2;
for (let d = -H; d <= H; d += 24) { const x = [], y = []; for (let o = 48000; o < 300000; o += 9973) { x.push(...bands(A[0], o)); y.push(...bands(V[0], o + lag * H + d)); } const c = corr(x, y); if (c > bf) { bf = c; fine = lag * H + d; } }
for (let k = 0; k < 2; k++) for (const v of [0, 1]) {
  let ra = 0, rv = 0; const end = Math.min(A[k].length, n - fine) - 5000; for (let i = 9600; i < end; i++) { ra += A[k][i] ** 2; rv += V[v][i + fine] ** 2; }
  const g = Math.sqrt(ra / rv), x = [], y = [], sc = V[v].map(q => q * g); for (let o = 9600; o < end; o += 1024) { x.push(...bands(A[k], o).map(q => Math.max(q, FLOOR))); y.push(...bands(sc, o + fine).map(q => Math.max(q, FLOOR))); }
  let d = 0; x.forEach((q, i) => { d += Math.abs(q - y[i]); });
  if (v === k && process.env.BAND) { const B = 30, dv = new Array(B).fill(0), lv = new Array(B).fill(0), N = x.length / B; x.forEach((q, i) => { dv[i % B] += (y[i] - q) / N; lv[i % B] += q / N; }); console.log('chip', k + 1, 'band Hz:nivå/diff', dv.map((q, i) => Math.round(47 * 1.22 ** i) + ':' + lv[i].toFixed(0) + '/' + q.toFixed(1)).join(' ')); }
  if (v === k) console.log(nsf.title, song, amt + '%', 'chip', k + 1, '| klangkorr', corr(x, y).toFixed(4), '| medelavvikelse', (d / x.length).toFixed(2), 'dB | VICE-nivå', (-20 * Math.log10(g)).toFixed(2), 'dB', k ? '' : `| start ${(fine / 48000).toFixed(2)} s, ${((end - 9600) / 48000).toFixed(0)} s jämförda`);
  else console.log('    (korskontroll spelarchip', k + 1, 'mot VICE-kanal', v + 1, corr(x, y).toFixed(3) + ')');
}
