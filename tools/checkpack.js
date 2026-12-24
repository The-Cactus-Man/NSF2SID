// node tools/checkpack.js <del av filnamn> <sid 0..100> <del> <delar>: varje bildruta genom C64-spelaren, två varv av loopen.
import { readFileSync } from 'node:fs';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { buildImage, capture, toSid } from '../src/export.js';
import { C64 } from './c64.js';
const fi = process.argv[2], [amt, part, parts, secs = 300] = process.argv.slice(3).map(Number), nsf = parseNsf(readFileSync(findFile(fi)));
const fx = { amount: amt / 100, bass: true, lead: true, pwm: true, drums: true };
const songs = Array.from({ length: nsf.songs }, (_, i) => i).filter(i => i % parts === part), captures = songs.map(s => capture(nsf, s, fx, secs));
let frames = 0, wrong = 0, max = 0, bad = 0;
for (let at = 0; at < songs.length; at += 4) {
  const l = songs.slice(at, at + 4), caps = captures.slice(at, at + 4), img = buildImage(nsf, l, { fx, captures: caps }), c = new C64(toSid(nsf, img), { sound: false }), S = img.sym, m = (n, ch) => c.ram[S[n] + ch];
  caps.forEach((cap, k) => {
    c.init(k); const n = cap.rows.length, total = n + Math.max(300, 2 * (n - cap.loop));
    for (let i = 0; i < total; i++) {
      c.frame(); frames++;
      const r = cap.rows[i < n ? i : cap.loop + (i - cap.loop) % (n - cap.loop)];
      for (let ch = 0; ch < 4; ch++) if (r[ch].lvl !== m('clv', ch) || r[ch].f !== (m('cfl', ch) | m('cfh', ch) << 8) || r[ch].aux !== m('cau', ch) || r[ch].on !== m('con', ch)) { if (!wrong++) console.log('första felet: låt', l[k] + 1, 'bildruta', i, 'stämma', ch); }
    }
  });
  max = Math.max(max, c.max); bad += c.bad.length;
}
console.log(`${nsf.title} SID ${amt}%: ${songs.length} låtar, ${frames} bildrutor, fel ${wrong}, max ${max} cykler, felskrivningar ${bad}`);
