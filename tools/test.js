// node tools/test.js [nsf-delsträng låt]...  Mäter SID mot NES, kanal för kanal.
import { readFileSync } from 'node:fs';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { render } from './render.js';
const args = process.argv.slice(2), jobs = args.length ? [] : [['Mega', 3], ['Robocop', 1]];
for (let i = 0; i < args.length; i += 2) jobs.push([args[i], +args[i + 1]]);
const SECS = 8, H = 800, rms = (a, o, n) => { let m = 0, s = 0; for (let i = 0; i < n; i++) m += a[o + i]; m /= n; for (let i = 0; i < n; i++) s += (a[o + i] - m) ** 2; return Math.sqrt(s / n); };
function pitch(a, o) { // autokorrelation med parabolisk toppsökning
  const N = 2400; if (o + N * 2 > a.length) return 0; const r = []; let e = 0; for (let i = 0; i < N; i++) e += a[o + i] ** 2; if (e / N < 1e-6) return 0;
  for (let l = 12; l < 1000; l++) { let s = 0, q = 0; for (let i = 0; i < N; i += 2) { s += a[o + i] * a[o + i + l]; q += a[o + i + l] ** 2 + a[o + i] ** 2; } r[l] = 2 * s / q; }
  let best = 0; for (let l = 13; l < 999; l++) if (r[l] > best) best = r[l];
  if (best < .9) return 0;
  for (let l = 13; l < 999; l++) if (r[l] > best * .97 && r[l] >= r[l - 1] && r[l] >= r[l + 1]) return 48000 / (l + (r[l - 1] - r[l + 1]) / (2 * (r[l - 1] - 2 * r[l] + r[l + 1]) || 1));
  return 0;
}
for (const [key, song] of jobs) {
  const nsf = parseNsf(readFileSync(findFile(key)));
  for (let ch = 0; ch < 5; ch++) {
    const mute = [1, 1, 1, 1, 1]; mute[ch] = 0;
    const d = render(nsf, song - 1, SECS, { mute }), sid = ch === 4 ? d.sid[0].map((x, i) => x + (d.sid[1][i] || 0)) : d.sid[ch === 1 || ch === 3 ? 1 : 0], n = Math.min(d.nes.length, sid.length);
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, k = 0, cents = [], silentErr = 0;
    for (let o = 4800; o + H < n; o += H) {
      const x = rms(d.nes, o, H), y = rms(sid, o, H); sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; k++;
      if (x < 2e-4 && y > 2e-3) silentErr++;
      if (ch !== 3 && (o / H) % 6 === 0) { const a = pitch(d.nes, o), b = pitch(sid, o); if (a && b) cents.push(Math.abs(1200 * Math.log2(b / a))); }
    }
    const corr = (k * sxy - sx * sy) / Math.sqrt((k * sxx - sx * sx) * (k * syy - sy * sy)); cents.sort((a, b) => a - b);
    console.log(key, song, ['puls1', 'puls2', 'triangel', 'brus', 'sampling'][ch].padEnd(8), 'nivåkorr', corr.toFixed(3), '| nivå SID/NES', (20 * Math.log10(Math.sqrt(syy / sxx))).toFixed(1), 'dB | tonfel median', cents.length ? cents[cents.length >> 1].toFixed(1) + ' cent, 90%: ' + cents[Math.floor(cents.length * .9)].toFixed(1) + ` (${cents.length} mätn.)` : '-', '| ljud vid tystnad', silentErr);
  }
}
