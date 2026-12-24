// node tools/dpcmscan.js <del> <delar> [låtar=8] [s=15]: vilka samplingar används i samlingen? Skriver JSON-rader.
import { readFileSync } from 'node:fs';
import { parseNsf, NsfMachine } from '../src/nsf.js';
import { allFiles } from './files.js';
const [part, parts, max = 8, secs = 15] = process.argv.slice(2).map(Number);
for (const [i, f] of allFiles().entries()) {
  if (i % parts !== part) continue;
  const o = { f, samples: {} };
  try {
    const nsf = parseNsf(readFileSync(f)); o.chips = nsf.chips; o.speed = nsf.speed; o.songs = nsf.songs; o.ok = 0; o.err = 0;
    for (let s = 0; s < Math.min(max, nsf.songs); s++) {
      try {
        const m = new NsfMachine(nsf, s, 48000, true); let any = 0; if (!m.initDone) o.init = (o.init | 0) + 1;
        for (let k = 0; k < secs * 60; k++) {
          const x = m.frame(), h = x.dmc.hit; if (x.p[0].vol || x.p[1].vol || x.tri.on || x.noi.vol) any = 1;
          if (h) { const key = h.addr.toString(16) + '+' + h.len, r = o.samples[key] ??= { n: 0, rates: {}, song: s + 1, loop: m.apu.dmc.reg >> 6 & 1, b: Buffer.from(Array.from({ length: h.len }, (_, j) => m.apu.readMem(h.addr + j > 0xffff ? h.addr + j - 0x8000 : h.addr + j))).toString('base64') }; r.n++; r.rates[x.dmc.rate] = (r.rates[x.dmc.rate] | 0) + 1; }
        }
        if (any) o.ok++; if (m.cpu.illegal) o.ill = (o.ill | 0) + 1;
      } catch (e) { o.err++; o.msg = e.message; }
    }
  } catch (e) { o.msg = e.message; }
  console.log(JSON.stringify(o));
}
