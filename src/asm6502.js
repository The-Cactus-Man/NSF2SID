// Liten tvåpass-assembler för player6502.js. Rad: "etikett: OP operand ; kommentar",
// "namn = uttryck", ".byte a,b", ".word a,b". Uttryck: summor av tal och namn, ev. < eller >.
import { OPCODES } from './cpu6502.js';
const MODES = ['IMP', 'IMM', 'ZP', 'ZPX', 'ZPY', 'ABS', 'ABX', 'ABY', 'IZX', 'IZY', 'REL', 'IND', 'ACC'], OP = {};
OPCODES.forEach((o, i) => { if (o.name !== '???') OP[o.name + ' ' + MODES[o.mode]] = i; });

export function assemble(src, org) {
  const sym = {}; let out;
  for (let pass = 0; pass < 2; pass++) {
    let pc = org; out = [];
    const val = e => {
      e = e.trim(); if (e[0] === '<') return val(e.slice(1)) & 255; if (e[0] === '>') return val(e.slice(1)) >> 8 & 255;
      let sum = 0;
      for (const [, sg, t] of e.matchAll(/([+-]?)\s*([$%\w.]+)/g)) {
        let v = t[0] === '$' ? parseInt(t.slice(1), 16) : t[0] === '%' ? parseInt(t.slice(1), 2) : /^\d/.test(t) ? +t : sym[t];
        if (v === undefined) { if (pass) throw new Error('Unknown name: ' + t); v = 0xffff; }
        sum += sg === '-' ? -v : v;
      }
      return sum;
    };
    const emit = (...b) => { for (const x of b) out.push(x & 255); pc += b.length; };
    src.split('\n').forEach((raw, ln) => {
      let s = raw.replace(/;.*/, '').trim(); if (!s) return;
      try {
        let m = s.match(/^(\w+)\s*=\s*(.+)$/); if (m) { sym[m[1]] = val(m[2]); return; }
        m = s.match(/^(\w+):\s*(.*)$/); if (m) { if (!pass && m[1] in sym) throw new Error('duplicate'); sym[m[1]] = pc; s = m[2]; if (!s) return; }
        const [, op0, a0] = s.match(/^(\.?\w+)\s*(.*)$/), op = op0.toUpperCase(), a = a0.trim();
        if (op === '.BYTE') return a.split(',').forEach(x => emit(val(x)));
        if (op === '.WORD') return a.split(',').forEach(x => { const v = val(x); emit(v, v >> 8); });
        const has = k => OP[op + ' ' + k] !== undefined, one = (k, v) => emit(OP[op + ' ' + k], v), two = (k, v) => emit(OP[op + ' ' + k], v, v >> 8);
        if (!a) { if (has('IMP')) return emit(OP[op + ' IMP']); if (has('ACC')) return emit(OP[op + ' ACC']); throw new Error('missing operand'); }
        if (a[0] === '#') return one('IMM', val(a.slice(1)));
        if (has('REL')) { const d = val(a) - pc - 2; if (pass && (d < -128 || d > 127)) throw new Error('branch too far ' + d); return one('REL', d); }
        if ((m = a.match(/^\((.+)\),y$/i))) return one('IZY', val(m[1]));
        m = a.match(/^(.+),([xy])$/i);
        const v = val(m ? m[1] : a), k = m ? m[2].toUpperCase() : '';
        if (v >= 0 && v < 256 && has('ZP' + k)) return one('ZP' + k, v);
        if (!has(k ? 'AB' + k : 'ABS')) throw new Error('unknown addressing mode');
        two(k ? 'AB' + k : 'ABS', v);
      } catch (e) { throw new Error(`asm line ${ln + 1}: ${raw.trim()}: ${e.message}`); }
    });
  }
  return { code: Uint8Array.from(out), sym };
}
