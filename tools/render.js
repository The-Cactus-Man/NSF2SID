// node tools/render.js <fil.nsf> <låt 1..> [sekunder=60] [utmapp=out] [sid-känsla 0..100]
// Skriver WAV: NES-referens och dual-SID, allt i mono, eller med SID-känsla bara den.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { findFile } from './files.js';
import { parseNsf } from '../src/nsf.js';
import { Engine } from '../src/engine.js';

// Mjuk gräns: starka samplingar på NES går annars över max.
const soft = x => { const m = Math.abs(x); return m < .8 ? x : Math.sign(x) * (.8 + .2 * Math.tanh((m - .8) / .2)); };
export function wav(channels, rate, gain = 3) {
  const n = Math.min(...channels.map(c => c.length)), k = channels.length, b = Buffer.alloc(44 + n * k * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * k * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(k, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * k * 2, 28); b.writeUInt16LE(k * 2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * k * 2, 40);
  for (let i = 0, o = 44; i < n; i++) for (const c of channels) { b.writeInt16LE(Math.round(soft(c[i] * gain) * 32767), o); o += 2; }
  return b;
}
export function render(nsf, song, secs, opt = {}) {
  const e = new Engine(nsf, song, opt); if (opt.mute) { e.setMute(opt.mute); e.cur = e.advance(); e.next = e.advance(); }
  const nes = [], sid = Array.from({ length: e.chips }, () => []), states = [];
  for (let i = 0; i < secs * 60; i++) { const f = e.frame(); nes.push(...f.nes); f.sid.forEach((a, c) => sid[c].push(...a)); states.push(f.state); }
  return { nes, sid, states, engine: e };
}
if (process.argv[1]?.endsWith('render.js')) {
  const [file, song = '1', secs = '60', out = 'out', amt = '0'] = process.argv.slice(2), nsf = parseNsf(readFileSync(findFile(file))), rate = 48000;
  mkdirSync(out, { recursive: true });
  const name = basename(findFile(file)).replace(/\.nsf$/i, '').split(/[[(]/)[0].trim() + ' ' + song.padStart(2, '0'), s = +song - 1;
  const fx = { amount: +amt / 100, bass: true, lead: true, pwm: true, drums: true }, d = render(nsf, s, +secs, { fx });
  const [a, b] = d.sid, mono = a.map((x, i) => (x + b[i]) / 2); // NES är mono
  if (!+amt) writeFileSync(join(out, name + ' - NES.wav'), wav([d.nes], rate, 1.9));
  writeFileSync(join(out, name + (+amt ? ` - SID-känsla ${amt}.wav` : ' - SID x2.wav')), wav([mono], rate, 6.1));
}
