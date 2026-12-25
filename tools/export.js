// node tools/export.js <file.nsf> [songs=all | 1-24 | 3,14] [--sid 0..100] [--without bass,lead,pwm,drums,samples] [--sid2 d420] [--out folder]
// Writes .sid (PSID v3, two SIDs) and .prg, split into several files if they do not fit.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { buildImage, capture, toSid, toPrg } from '../src/export.js';

const a = process.argv.slice(2);
const opt = (n, d) => { const i = a.indexOf('--' + n); return i < 0 ? d : a.splice(i, 2)[1]; };
const amount = +opt('sid', 0) / 100, no = opt('without', '').split(','), sid2 = parseInt(opt('sid2', 'd420'), 16), out = opt('out', 'out');
const [file, list = 'all'] = a, nsf = parseNsf(readFileSync(findFile(file)));
mkdirSync(out, { recursive: true });
const fx = { amount, bass: !no.includes('bass'), lead: !no.includes('lead'), pwm: !no.includes('pwm'), drums: !no.includes('drums'), digi: !no.includes('samples') };
let songs = list === 'all' ? Array.from({ length: nsf.songs }, (_, i) => i)
  : list.split(',').flatMap(x => { const [p, q = p] = x.split('-').map(Number); return Array.from({ length: q - p + 1 }, (_, i) => p + i - 1); });
songs = songs.filter(s => s >= 0 && s < nsf.songs);
const caps = new Map(songs.map(s => [s, capture(nsf, s, fx)]));
const name = basename(findFile(file)).replace(/\.nsf$/i, '').split(/[[(]/)[0].trim() + (amount ? ' SID' + Math.round(amount * 100) : ' NES');
const build = l => buildImage(nsf, l, { fx, sid2, captures: l.map(s => caps.get(s)) });
for (let part = 1; songs.length; part++) {
  const all = songs.length;
  let n = all, img;
  for (;;) { try { img = build(songs.slice(0, n)); break; } catch (e) { if (!e.tooBig || n === 1) throw e; n--; } }
  const l = songs.slice(0, n); songs = songs.slice(n);
  const tag = list !== 'all' ? ' ' + list : part > 1 || n < all ? ' part ' + part : '';
  writeFileSync(join(out, name + tag + '.sid'), toSid(nsf, img, Math.max(0, l.indexOf(nsf.start - 1))));
  writeFileSync(join(out, name + tag + '.prg'), toPrg(img));
  for (const i of img.info) console.log(String(i.song + 1).padStart(3), (i.frames * nsf.speed / 1e6).toFixed(1).padStart(6) + ' s', i.kind.padEnd(20), 'loops from', (i.loop * nsf.speed / 1e6).toFixed(1) + ' s,', i.bytes, 'bytes');
  console.log(`${name + tag}: ${n} songs, $${img.load.toString(16)}-$${(img.end - 1).toString(16)}, ${img.image.length} bytes`);
}
