// node tools/export.js <fil.nsf> [låtar=alla | 1-24 | 3,14] [--sid 0..100] [--utan bas,lead,pwm,trummor,samplingar] [--sid2 d420] [--ut mapp]
// Skriver .sid (PSID v3, två SID) och .prg. Får inte allt plats delas det på flera filer.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { buildImage, capture, toSid, toPrg } from '../src/export.js';

const a = process.argv.slice(2);
const opt = (n, d) => { const i = a.indexOf('--' + n); return i < 0 ? d : a.splice(i, 2)[1]; };
const amount = +opt('sid', 0) / 100, no = opt('utan', '').split(','), sid2 = parseInt(opt('sid2', 'd420'), 16), out = opt('ut', 'out');
const [file, list = 'alla'] = a, nsf = parseNsf(readFileSync(findFile(file)));
mkdirSync(out, { recursive: true });
const fx = { amount, bass: !no.includes('bas'), lead: !no.includes('lead'), pwm: !no.includes('pwm'), drums: !no.includes('trummor'), digi: !no.includes('samplingar') };
let songs = list === 'alla' ? Array.from({ length: nsf.songs }, (_, i) => i)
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
  const tag = list !== 'alla' ? ' ' + list : part > 1 || n < all ? ' del ' + part : '';
  writeFileSync(join(out, name + tag + '.sid'), toSid(nsf, img, Math.max(0, l.indexOf(nsf.start - 1))));
  writeFileSync(join(out, name + tag + '.prg'), toPrg(img));
  for (const i of img.info) console.log(String(i.song + 1).padStart(3), (i.frames * nsf.speed / 1e6).toFixed(1).padStart(6) + ' s', i.kind.padEnd(20), 'loop från', (i.loop * nsf.speed / 1e6).toFixed(1) + ' s,', i.bytes, 'byte');
  console.log(`${name + tag}: ${n} låtar, $${img.load.toString(16)}-$${(img.end - 1).toString(16)}, ${img.image.length} byte`);
}
