// 6502 utan decimalläge (som i NES 2A03). Bara officiella instruktioner;
// inofficiella räknas i `illegal` och behandlas som NOP av rätt längd.

const IMP = 0, IMM = 1, ZP = 2, ZPX = 3, ZPY = 4, ABS = 5, ABX = 6, ABY = 7, IZX = 8, IZY = 9, REL = 10, IND = 11, ACC = 12;
const LEN = [1, 2, 2, 2, 2, 3, 3, 3, 2, 2, 2, 3, 1];

export const OPCODES = new Array(256).fill(null);
const def = (name, list) => { for (const [op, mode, cyc, pageExtra] of list) OPCODES[op] = { name, mode, cyc, px: pageExtra ? 1 : 0 }; };
const alu = (name, b) => def(name, [
  [b + 0x09, IMM, 2], [b + 0x05, ZP, 3], [b + 0x15, ZPX, 4], [b + 0x0d, ABS, 4],
  [b + 0x1d, ABX, 4, 1], [b + 0x19, ABY, 4, 1], [b + 0x01, IZX, 6], [b + 0x11, IZY, 5, 1]]);
alu('ORA', 0x00); alu('AND', 0x20); alu('EOR', 0x40); alu('ADC', 0x60); alu('LDA', 0xa0); alu('CMP', 0xc0); alu('SBC', 0xe0);
def('STA', [[0x85, ZP, 3], [0x95, ZPX, 4], [0x8d, ABS, 4], [0x9d, ABX, 5], [0x99, ABY, 5], [0x81, IZX, 6], [0x91, IZY, 6]]);
const rmw = (name, b, acc) => def(name, [
  ...(acc ? [[b + 0x0a, ACC, 2]] : []), [b + 0x06, ZP, 5], [b + 0x16, ZPX, 6], [b + 0x0e, ABS, 6], [b + 0x1e, ABX, 7]]);
rmw('ASL', 0x00, 1); rmw('ROL', 0x20, 1); rmw('LSR', 0x40, 1); rmw('ROR', 0x60, 1); rmw('DEC', 0xc0); rmw('INC', 0xe0);
def('LDX', [[0xa2, IMM, 2], [0xa6, ZP, 3], [0xb6, ZPY, 4], [0xae, ABS, 4], [0xbe, ABY, 4, 1]]);
def('LDY', [[0xa0, IMM, 2], [0xa4, ZP, 3], [0xb4, ZPX, 4], [0xac, ABS, 4], [0xbc, ABX, 4, 1]]);
def('STX', [[0x86, ZP, 3], [0x96, ZPY, 4], [0x8e, ABS, 4]]);
def('STY', [[0x84, ZP, 3], [0x94, ZPX, 4], [0x8c, ABS, 4]]);
def('CPX', [[0xe0, IMM, 2], [0xe4, ZP, 3], [0xec, ABS, 4]]);
def('CPY', [[0xc0, IMM, 2], [0xc4, ZP, 3], [0xcc, ABS, 4]]);
def('BIT', [[0x24, ZP, 3], [0x2c, ABS, 4]]);
[['BPL', 0x10], ['BMI', 0x30], ['BVC', 0x50], ['BVS', 0x70], ['BCC', 0x90], ['BCS', 0xb0], ['BNE', 0xd0], ['BEQ', 0xf0]]
  .forEach(([n, o]) => def(n, [[o, REL, 2]]));
[['CLC', 0x18], ['SEC', 0x38], ['CLI', 0x58], ['SEI', 0x78], ['CLV', 0xb8], ['CLD', 0xd8], ['SED', 0xf8],
 ['TAX', 0xaa], ['TXA', 0x8a], ['TAY', 0xa8], ['TYA', 0x98], ['TSX', 0xba], ['TXS', 0x9a],
 ['INX', 0xe8], ['INY', 0xc8], ['DEX', 0xca], ['DEY', 0x88], ['NOP', 0xea]].forEach(([n, o]) => def(n, [[o, IMP, 2]]));
def('PHA', [[0x48, IMP, 3]]); def('PHP', [[0x08, IMP, 3]]); def('PLA', [[0x68, IMP, 4]]); def('PLP', [[0x28, IMP, 4]]);
def('JMP', [[0x4c, ABS, 3], [0x6c, IND, 5]]); def('JSR', [[0x20, ABS, 6]]);
def('RTS', [[0x60, IMP, 6]]); def('RTI', [[0x40, IMP, 6]]); def('BRK', [[0x00, IMP, 7]]);
const COL = [IMM, IZX, IMM, IZX, ZP, ZP, ZP, ZP, IMP, IMM, IMP, IMM, ABS, ABS, ABS, ABS, REL, IZY, IMP, IZY, ZPX, ZPX, ZPX, ZPX, IMP, ABY, IMP, ABY, ABX, ABX, ABX, ABX];
for (let i = 0; i < 256; i++) if (!OPCODES[i]) OPCODES[i] = { name: '???', mode: COL[i & 31], cyc: 2, px: 0 };

export class Cpu {
  constructor(read, write) {
    this.read = read; this.write = write;
    this.a = this.x = this.y = 0; this.sp = 0xff; this.pc = 0;
    this.c = this.z = this.v = this.n = 0; this.i = 1; this.d = 0;
    this.cycles = 0; this.illegal = 0;
  }
  push(v) { this.write(0x100 | this.sp, v); this.sp = (this.sp - 1) & 255; }
  pop() { this.sp = (this.sp + 1) & 255; return this.read(0x100 | this.sp); }
  nz(v) { this.z = v === 0 ? 1 : 0; this.n = v >> 7; return v; }
  flags() { return this.c | this.z << 1 | this.i << 2 | this.d << 3 | 0x20 | this.v << 6 | this.n << 7; }
  setFlags(p) { this.c = p & 1; this.z = p >> 1 & 1; this.i = p >> 2 & 1; this.d = p >> 3 & 1; this.v = p >> 6 & 1; this.n = p >> 7; }
  adc(m) { const r = this.a + m + this.c; this.v = (~(this.a ^ m) & (this.a ^ r)) >> 7 & 1; this.c = r >> 8; this.a = this.nz(r & 255); }
  cmp(r, m) { this.c = r >= m ? 1 : 0; this.nz((r - m) & 255); }

  step() {
    const rd = this.read, pc = this.pc, op = OPCODES[rd(pc)], mode = op.mode;
    this.pc = (pc + LEN[mode]) & 0xffff;
    this.cycles += op.cyc;
    let ad = 0, b, h;
    switch (mode) {
      case IMM: ad = (pc + 1) & 0xffff; break;
      case ZP: ad = rd(pc + 1); break;
      case ZPX: ad = (rd(pc + 1) + this.x) & 255; break;
      case ZPY: ad = (rd(pc + 1) + this.y) & 255; break;
      case ABS: ad = rd(pc + 1) | rd(pc + 2) << 8; break;
      case ABX: b = rd(pc + 1) | rd(pc + 2) << 8; ad = (b + this.x) & 0xffff; if (op.px && (b ^ ad) & 0xff00) this.cycles++; break;
      case ABY: b = rd(pc + 1) | rd(pc + 2) << 8; ad = (b + this.y) & 0xffff; if (op.px && (b ^ ad) & 0xff00) this.cycles++; break;
      case IZX: b = (rd(pc + 1) + this.x) & 255; ad = rd(b) | rd((b + 1) & 255) << 8; break;
      case IZY: h = rd(pc + 1); b = rd(h) | rd((h + 1) & 255) << 8; ad = (b + this.y) & 0xffff; if (op.px && (b ^ ad) & 0xff00) this.cycles++; break;
      case REL: b = rd(pc + 1); ad = (this.pc + (b < 128 ? b : b - 256)) & 0xffff; break;
      case IND: b = rd(pc + 1) | rd(pc + 2) << 8; ad = rd(b) | rd((b & 0xff00) | ((b + 1) & 255)) << 8; break;
    }
    let m;
    switch (op.name) {
      case 'LDA': this.a = this.nz(rd(ad)); break;
      case 'LDX': this.x = this.nz(rd(ad)); break;
      case 'LDY': this.y = this.nz(rd(ad)); break;
      case 'STA': this.write(ad, this.a); break;
      case 'STX': this.write(ad, this.x); break;
      case 'STY': this.write(ad, this.y); break;
      case 'ORA': this.a = this.nz(this.a | rd(ad)); break;
      case 'AND': this.a = this.nz(this.a & rd(ad)); break;
      case 'EOR': this.a = this.nz(this.a ^ rd(ad)); break;
      case 'ADC': this.adc(rd(ad)); break;
      case 'SBC': this.adc(rd(ad) ^ 255); break;
      case 'CMP': this.cmp(this.a, rd(ad)); break;
      case 'CPX': this.cmp(this.x, rd(ad)); break;
      case 'CPY': this.cmp(this.y, rd(ad)); break;
      case 'BIT': m = rd(ad); this.z = (m & this.a) === 0 ? 1 : 0; this.v = m >> 6 & 1; this.n = m >> 7; break;
      case 'ASL': m = mode === ACC ? this.a : rd(ad); this.c = m >> 7; this.put(mode, ad, m << 1 & 255); break;
      case 'ROL': m = mode === ACC ? this.a : rd(ad); b = this.c; this.c = m >> 7; this.put(mode, ad, (m << 1 | b) & 255); break;
      case 'LSR': m = mode === ACC ? this.a : rd(ad); this.c = m & 1; this.put(mode, ad, m >> 1); break;
      case 'ROR': m = mode === ACC ? this.a : rd(ad); b = this.c; this.c = m & 1; this.put(mode, ad, m >> 1 | b << 7); break;
      case 'INC': this.put(mode, ad, (rd(ad) + 1) & 255); break;
      case 'DEC': this.put(mode, ad, (rd(ad) - 1) & 255); break;
      case 'INX': this.x = this.nz((this.x + 1) & 255); break;
      case 'INY': this.y = this.nz((this.y + 1) & 255); break;
      case 'DEX': this.x = this.nz((this.x - 1) & 255); break;
      case 'DEY': this.y = this.nz((this.y - 1) & 255); break;
      case 'TAX': this.x = this.nz(this.a); break;
      case 'TXA': this.a = this.nz(this.x); break;
      case 'TAY': this.y = this.nz(this.a); break;
      case 'TYA': this.a = this.nz(this.y); break;
      case 'TSX': this.x = this.nz(this.sp); break;
      case 'TXS': this.sp = this.x; break;
      case 'PHA': this.push(this.a); break;
      case 'PLA': this.a = this.nz(this.pop()); break;
      case 'PHP': this.push(this.flags() | 0x10); break;
      case 'PLP': this.setFlags(this.pop()); break;
      case 'BPL': this.br(!this.n, ad); break;
      case 'BMI': this.br(this.n, ad); break;
      case 'BVC': this.br(!this.v, ad); break;
      case 'BVS': this.br(this.v, ad); break;
      case 'BCC': this.br(!this.c, ad); break;
      case 'BCS': this.br(this.c, ad); break;
      case 'BNE': this.br(!this.z, ad); break;
      case 'BEQ': this.br(this.z, ad); break;
      case 'JMP': this.pc = ad; break;
      case 'JSR': b = (this.pc - 1) & 0xffff; this.push(b >> 8); this.push(b & 255); this.pc = ad; break;
      case 'RTS': b = this.pop(); this.pc = ((b | this.pop() << 8) + 1) & 0xffff; break;
      case 'RTI': this.setFlags(this.pop()); b = this.pop(); this.pc = b | this.pop() << 8; break;
      case 'BRK': b = (pc + 2) & 0xffff; this.push(b >> 8); this.push(b & 255); this.push(this.flags() | 0x10); this.i = 1;
        this.pc = rd(0xfffe) | rd(0xffff) << 8; break;
      case 'CLC': this.c = 0; break; case 'SEC': this.c = 1; break;
      case 'CLI': this.i = 0; break; case 'SEI': this.i = 1; break;
      case 'CLD': this.d = 0; break; case 'SED': this.d = 1; break;
      case 'CLV': this.v = 0; break; case 'NOP': break;
      default: this.illegal++;
    }
  }
  put(mode, ad, v) { this.nz(v); if (mode === ACC) this.a = v; else this.write(ad, v); }
  br(cond, ad) { if (cond) { this.cycles += (this.pc ^ ad) & 0xff00 ? 2 : 1; this.pc = ad; } }
}
