// node tools/checkpack.js <del av filnamn> <sid 0..100> <del> <delar>: varje bildruta genom C64-spelaren, två varv av loopen.
import { readFileSync } from 'node:fs';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { buildImage, capture, toSid } from '../src/export.js';
import { C64 } from './c64.js';
const fi = process.argv[2], [amt, part, parts, secs = 300] = process.argv.slice(3).map(Number), nsf = parseNsf(readFileSync(findFile(fi)));
const fx = { amount: amt / 100, bass: true, lead: true, pwm: true, drums: true };
const songs = Array.from({ length: nsf.songs }, (_, i) => i).filter(i => i % parts === part), captures = songs.map(s => capture(nsf, s, fx, secs));
let frames = 0, wrong = 0, max = 0, bad = 0, lost = 0;
for (let at = 0, k; at < songs.length; at += k) {
  let img; for (k = 4; ; k--) try { img = buildImage(nsf, songs.slice(at, at + k), { fx, captures: captures.slice(at, at + k) }); break; } catch (e) { if (!e.tooBig || k === 1) throw e; }
  const l = songs.slice(at, at + k), caps = captures.slice(at, at + k), c = new C64(toSid(nsf, img), { sound: false }), S = img.sym, m = (n, ch) => c.ram[S[n] + ch];
  caps.forEach((cap, k) => {
    c.init(k); const n = cap.rows.length, total = n + Math.max(300, 2 * (n - cap.loop));
    for (let i = 0; i < total; i++) {
      c.frame(); frames++;
      const r = cap.rows[i < n ? i : cap.loop + (i - cap.loop) % (n - cap.loop)];
      for (let ch = 0; ch < 5; ch++) if (r[ch].lvl !== m('clv', ch) || (ch === 4 && r[ch].aux ? img.addrs[k](r[ch].f) : r[ch].f) !== (m('cfl', ch) | m('cfh', ch) << 8) || r[ch].aux !== m('cau', ch) || r[ch].on !== m('con', ch)) { if (!wrong++) console.log('första felet: låt', l[k] + 1, 'bildruta', i, 'stämma', ch); }
    }
  });
  max = Math.max(max, c.max); bad += c.bad.length; lost += c.lost;
}
console.log(`${nsf.title} SID ${amt}%: ${songs.length} låtar, ${frames} bildrutor, fel ${wrong}, max ${max} cykler, NMI tappade ${lost}, felskrivningar ${bad}`);
