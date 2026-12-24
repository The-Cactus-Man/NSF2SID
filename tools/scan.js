// node tools/scan.js [del av filnamn]: provkör alla låtar och skriver en översikt.
import { readFileSync } from 'node:fs';
import { allFiles, findFile } from './files.js';
import { parseNsf, NsfMachine } from '../src/nsf.js';
for (const f of process.argv[2] ? [findFile(process.argv[2])] : allFiles()) {
  const nsf = parseNsf(readFileSync(f));
  console.log(`\n${nsf.title} | ${nsf.songs} låtar | load ${nsf.load.toString(16)} init ${nsf.init.toString(16)} play ${nsf.play.toString(16)} | ${nsf.speed} us | banker ${nsf.banks} | extrachip ${nsf.chips.join() || '-'}`);
  for (let s = 0; s < nsf.songs; s++) {
    const m = new NsfMachine(nsf, s, 48000), on = [0, 0, 0, 0]; let rise = 0, short = 0, last = [0, 0], F = 1200;
    for (let i = 0; i < F; i++) {
      const x = m.frame();
      x.p.forEach((p, k) => { if (p.vol) on[k]++; if (last[k] && p.vol > last[k]) rise++; last[k] = p.vol; });
      if (x.tri.on) on[2]++; if (x.noi.vol) { on[3]++; if (x.noi.short) short++; }
    }
    console.log(String(s + 1).padStart(3), 'P1 P2 T N %:', on.map(v => String(Math.round(v / F * 100)).padStart(3)).join(' '), '| höjningar', String(rise).padStart(4), '| metallbrus', short, '| DPCM', m.apu.dmc.used ? 'ja' : '-', '| PLAY max', m.playMax, m.initDone ? '' : 'INIT ej klar', m.cpu.illegal ? 'inoff. instr ' + m.cpu.illegal : '');
  }
}
