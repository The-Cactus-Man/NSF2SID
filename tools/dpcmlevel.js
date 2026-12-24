// node tools/dpcmlevel.js <scan.jsonl> <del> <delar>: varje samplings styrka på SID mot NES (över 100 Hz), en låt per spel.
import { readFileSync } from 'node:fs';
import { parseNsf } from '../src/nsf.js';
import { Engine } from '../src/engine.js';
import { classify } from '../src/dpcm.js';
const [file, part, parts] = process.argv.slice(2), R = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse).filter(r => Object.keys(r.samples).length);
const hp = () => { let a = 0, b = 0, p = 0; return x => { a += (x - a) * 0.013; const y = x - a; b += (y - b) * 0.013; return y - b; }; };
for (const [i, r] of R.entries()) {
  if (i % parts != part) continue;
  const cnt = {}; for (const s of Object.values(r.samples)) cnt[s.song] = (cnt[s.song] | 0) + 1;
  const song = +Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0], nsf = parseNsf(readFileSync(r.f)), e = new Engine(nsf, song - 1, { fx: { amount: 0, bass: true, lead: true, pwm: true, drums: true } });
  e.setMute([1, 1, 1, 1, 0]);
  const orig = e.nes.apu.sample.bind(e.nes.apu); let last = null; e.nes.apu.sample = (a, l) => { last = a.toString(16) + '+' + l; return orig(a, l); };
  const A = hp(), B = hp(), acc = {}; let ids = [], cur = '-', prev = null;
  const adv = e.advance.bind(e); e.advance = () => { last = null; const s = adv(); s.id = last; return s; }; e.cur = e.advance(); e.next = e.advance();
  for (let k = 0; k < 720; k++) {
    const f = e.frame(); if (f.state.id) { cur = f.state.id + '@' + f.state.dmc.rate; }
    let a = 0, b = 0; for (let j = 0; j < f.nes.length; j++) a += A(f.nes[j]) ** 2; for (let j = 0; j < f.sid[0].length; j++) b += B(f.sid[0][j] + f.sid[1][j]) ** 2;
    const o = acc[cur] ??= { a: 0, b: 0, n: 0, kind: '' }; o.a += a; o.b += b; if (f.state.id) o.n++; if (f.state.kind) o.kind = f.state.kind;
  }
  for (const [id, o] of Object.entries(acc)) if (o.a > 1e-3) console.log(JSON.stringify({ f: r.f, song, id, n: o.n, kind: o.kind, nes: +Math.sqrt(o.a / 800).toFixed(4), db: +(10 * Math.log10(o.b / o.a)).toFixed(1) }));
}
