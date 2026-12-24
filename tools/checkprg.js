// node tools/checkprg.js <fil.sid>: startar bilden som .prg (SYS 2061) och trycker mellanslag.
import { readFileSync } from 'node:fs';
import { C64 } from './c64.js';
const c = new C64(readFileSync(process.argv[2]), { sound: false }), ram = c.ram, run = n => { const e = c.cpu.cycles + n; while (c.cpu.cycles < e) c.cpu.step(); };
console.log('BASIC-rad:', [...ram.subarray(0x801, 0x80d)].map(x => x.toString(16)).join(' ')); c.cpu.pc = 2061; c.cpu.sp = 0xf6;
let w = 0; c.log = () => w++; run(985248 * 3); console.log('SID-skrivningar på 3 s:', w, 'PC', c.cpu.pc.toString(16)); w = 0;
const base = ram.slice(0x800, 0x900); c.key = 0xef; run(40000); c.key = 0xff; run(985248); const diff = []; ram.subarray(0x800, 0x900).forEach((v, i) => { if (v !== base[i]) diff.push((0x800 + i).toString(16) + ':' + base[i] + '->' + v); });
console.log('efter mellanslag:', w, 'skrivningar, ändrat:', diff.join(' '), '| felskrivningar', c.bad.length, c.bad.slice(0, 3));
