// node tools/verify.js <del av filnamn> <låt> <sid 0..100> [sekunder=12]: exporterad .sid mot spelarens ljud.
import { readFileSync } from 'node:fs';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { Engine } from '../src/engine.js';
import { buildImage, toSid } from '../src/export.js';
import { SLOT } from '../src/player6502.js';
import { C64 } from './c64.js';
import { MID } from '../src/translator.js';
import { bands, corr } from './compare.js';
const fi = process.argv[2], [song, amt, secs = 12] = process.argv.slice(3).map(Number), nsf = parseNsf(readFileSync(findFile(fi)));
const fx = { amount: amt / 100, bass: true, lead: true, pwm: true, drums: true }, F = secs * 60;
const e = new Engine(nsf, song - 1, { fx }), A = [[], []], B = [[], []];
for (let i = 0; i < F; i++) e.frame().sid.forEach((a, c) => { for (const x of a) A[c].push(x); });
const img = buildImage(nsf, [song - 1], { fx }); const err = []; let slow = 0;
const c = new C64(toSid(nsf, img), { log: w => {
  if (w.reg % 7 !== 4 || w.reg > 11 || w.v !== 0x20) return;
  const v = c.sid[w.chip].v[Math.floor(w.reg / 7)]; if (v.env > 8 && !(v.ctl & 0x20 && v.f)) err.push((v.acc - MID) / 0x1000000 * 100);
} });
const wait = img.sym.wait, step = c.cpu.step.bind(c.cpu); let seen = 0, calc = 0; c.cpu.step = () => { if (c.cpu.pc === wait && seen !== c.k) { seen = c.k; calc = Math.max(calc, c.cpu.cycles - c.t0 - c.N * (c.k - 1)); } step(); };
c.init(0);
for (let i = 0; i < F; i++) { c.frame(); c.sid.forEach((s, k) => { for (const x of s.rs.out) B[k].push(x); s.rs.out.length = 0; }); }
const lag = Math.round((c.t0 + 16420 + SLOT + 150) / 985248 * 48000); // C64-ljudet börjar vid init och skriver SLOT cykler in i bilden
for (let k = 0; k < 2; k++) {
  const X = [], Y = [], p = [], q = []; for (let o = 4800; o + 5000 + lag < Math.min(A[k].length, B[k].length); o += 1024) { X.push(...bands(A[k], o)); Y.push(...bands(B[k], o + lag)); }
  let d = 0; for (let i = 0; i < X.length; i++) d += Math.abs(X[i] - Y[i]); let ra = 0, rb = 0; for (let i = 0; i < A[k].length - lag - 5000; i++) { ra += A[k][i] ** 2; rb += B[k][i + lag] ** 2; }
  console.log(nsf.title, song, 'SID', amt + '%', 'chip', k + 1, '| klangkorr', corr(X, Y).toFixed(4), '| medelavvikelse', (d / X.length).toFixed(2), 'dB | nivåskillnad', (10 * Math.log10(rb / ra)).toFixed(2), 'dB');
}
err.sort((a, b) => a - b); const q = f => err.length ? err[Math.floor((err.length - 1) * f)].toFixed(2) : '-';
console.log(`   beräkning klar senast ${calc} av SLOT ${SLOT} | röstbyten ${err.length}, fasfel % av en period: 5%/50%/95% ${q(.05)} / ${q(.5)} / ${q(.95)} | max ${c.max} av ${c.N} cykler | NMI ${c.nmis}, tappade ${c.lost} | felskrivningar ${c.bad.length} | inoff. ${c.cpu.illegal}`);
