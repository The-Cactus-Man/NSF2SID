// node tools/soak.js <del av filnamn> <chip> [sid 0..100]: kör alla låtar 10 s genom hela kedjan, letar fel och klippning.
import { readFileSync } from 'node:fs';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { Engine } from '../src/engine.js';
const f = findFile(process.argv[2]), [chips, amt = 0] = process.argv.slice(3).map(Number), nsf = parseNsf(readFileSync(f));
let peak = 0, peakNes = 0, fail = 0;
const [sp = 0, sn = 1] = process.argv.slice(5).map(Number); // del, delar
for (let s = sp; s < nsf.songs; s += sn) {
  try {
    const e = new Engine(nsf, s, { chips, fx: { amount: amt / 100, bass: true, lead: true, pwm: true, drums: true } });
    for (let i = 0; i < 600; i++) {
      const r = e.frame(), [a, b] = r.sid;
      for (let k = 0; k < Math.min(a.length, b ? b.length : 1e9); k++) peak = Math.max(peak, Math.abs(b ? (a[k] * .5 + b[k] * .5) * 1.6 : a[k]) * 3.8, Math.abs(b ? (a[k] * .25 + b[k] * .75) * 1.6 : a[k]) * 3.8);
      for (const x of r.nes) peakNes = Math.max(peakNes, Math.abs(x) * 1.9);
    }
  } catch (err) { fail++; console.log('låt', s + 1, err.message); }
}
console.log(nsf.title, chips, 'SID |', nsf.songs, 'låtar, fel:', fail, '| topp SID', peak.toFixed(2), 'NES', peakNes.toFixed(2));
