// NSF -> .sid (PSID v3, två SID) och fristående .prg.
import { NsfMachine, usesSamples } from './nsf.js';
import { SID_CLOCK } from './sid.js';
import { Arranger, buildFx } from './arranger.js';
import { buildPlayer, ORG } from './player6502.js';

const TOP = 0xd000;

// Hittar loopen: minsta P där slutet av inspelningen upprepar sig i minst P bildrutor.
function findLoop(keys) {
  const n = keys.length;
  for (let P = 30; P <= n / 2; P++) {
    let k = n - P - 1;
    while (k >= 0 && keys[k] === keys[k + P]) k--;
    if (n - P - k - 1 >= Math.max(P, 1500)) return { start: k + 1, end: k + 1 + P };
  }
  return null;
}
// Envelopes och längdräknare i NES går inte exakt i takt med PLAY, så notlängder kan
// skilja en bildruta mellan varven. Här räknas därför bara tonhöjder, med +-1 bildruta.
function findLooseLoop(rows) {
  const n = rows.length, F = [0, 1, 2, 3, 4].map(c => Int32Array.from(rows, r => r[c].f));
  const miss = (k, P) => {
    for (const f of F) { const x = f[k], j = k + P; if (x !== f[j] && x !== f[j - 1] && x !== f[Math.min(n - 1, j + 1)]) return 1; }
    return 0;
  };
  for (let P = 30; P <= n / 2; P++) {
    const at = []; // avvikelser, bakifrån
    let k = n - P - 1;
    for (; k >= 0; k--) if (miss(k, P)) { at.push(k); if (at.length > 8 && at[at.length - 9] - k < 120 || at.length > 8 + (n - P - k) * 0.02) break; }
    const from = k < 0 ? 0 : at[Math.max(0, at.length - 9)] + 1;
    if (n - P - from >= Math.max(P, 1500)) return { start: from, end: from + P };
  }
  return null;
}

export function capture(nsf, song, fxOpt, maxSecs = 300) {
  const samples = usesSamples(nsf, song), m = new NsfMachine(nsf, song, 48000, true), arr = new Arranger(buildFx(fxOpt, samples), nsf.speed / 1e6), rows = [], keys = [], ids = new Map(), hz = 1e6 / nsf.speed;
  const silent = r => !r.some((v, i) => i < 4 ? v.lvl : v.aux); let loop = null, quiet = 0;
  for (const secs of [60, 120, 200, maxSecs]) {
    while (rows.length < secs * hz) {
      const r = arr.row(m.frame()), s = r.map(v => [v.f, v.lvl, v.aux, v.on]).join(); if (!ids.has(s)) ids.set(s, ids.size);
      rows.push(r); keys.push(ids.get(s)); quiet = silent(r) ? quiet + 1 : 0;
    }
    if (quiet > 5 * hz) { const end = rows.length - quiet; return { samples, digis: arr.digis, rows: rows.slice(0, end + 2), loop: end + 1, kind: 'slutar' }; }
    if ((loop = findLoop(keys))) return { samples, digis: arr.digis, rows: rows.slice(0, loop.end), loop: loop.start, kind: 'loop' };
    if ((loop = findLooseLoop(rows))) return { samples, digis: arr.digis, rows: rows.slice(0, loop.end), loop: loop.start, kind: 'loop (+-1 bildruta)' };
  }
  return { samples, digis: arr.digis, rows: rows.slice(0, Math.round(180 * hz)), loop: 0, kind: 'ingen loop hittad, klipps vid 3 min' };
}

class Pool { // packar händelser; upprepningar blir hänvisningar till tidigare råa händelser
  constructor(base) { this.base = base; this.b = []; this.index = new Map(); }
  word(v) { this.b.push(v & 255, v >> 8); }
  events(evs) {
    let lit = [];
    const flush = () => {
      for (let i = 0; i < lit.length; i += 63) {
        const part = lit.slice(i, i + 63); this.b.push(part.length); const at = this.b.length;
        part.forEach((e, k) => { this.b.push(...e.bytes); const l = this.index.get(e.key); const ref = { at: at + k * 4, left: part.length - k, keys: part, k }; if (l) l.push(ref); else this.index.set(e.key, [ref]); });
      }
      lit = [];
    };
    for (let i = 0; i < evs.length;) {
      let best = 0, at = 0;
      for (const c of this.index.get(evs[i].key) || []) {
        if (c.left <= best) continue;
        let n = 0; while (n < c.left && n < 127 && i + n < evs.length && c.keys[c.k + n].key === evs[i + n].key) n++;
        if (n > best) { best = n; at = c.at; }
      }
      if (best >= 2) { flush(); this.b.push(0x80 | best); this.word(this.base + at); i += best; }
      else { lit.push(evs[i++]); if (lit.length === 63) flush(); }
    }
    flush();
  }
}
function toEvents(rows, ch, addr) {
  const out = []; let last = null;
  for (const r of rows) {
    let v = r[ch]; if (ch === 4 && v.aux) v = { ...v, f: addr(v.f) }; const st = v.lvl | v.aux << 4;
    if (last && !v.on && last.n < 255 && last.st === st && last.f === v.f) { last.n++; continue; }
    last = { n: 1, st, f: v.f, on: v.on }; out.push(last);
  }
  return out.map(e => ({ bytes: [e.n, e.st | e.on << 7, e.f & 255, e.f >> 8], key: (e.n * 256 + (e.st | e.on << 7)) * 65536 + e.f }));
}

// songs: lista av låtnummer (från 0). Ger { image, load, init, play, songs: [info], size }
export function buildImage(nsf, songs, { fx: fxOpt, sid2 = 0xd420, captures } = {}) {
  const N = Math.round(SID_CLOCK * nsf.speed / 1e6), fx = buildFx(fxOpt);
  if (N < 16000 || N > 20500) throw new Error('Spelhastigheten stöds inte vid export (' + nsf.speed + ' µs)');
  const { code, sym } = buildPlayer({ N, sid2, fx, songs: songs.length });
  const tab = [], pool = new Pool(ORG + code.length + songs.length * 32), info = [];
  // Samplingar: ett volymvärde per byte, med filterläget i övre halvan. Bara de som används, lika delas mellan låtar.
  const digi = [], digiAt = new Map(), caps = songs.map((s, i) => captures?.[i] || capture(nsf, s, fxOpt));
  const addrs = caps.map(c => { const m = new Map(); for (const n of new Set(c.rows.filter(r => r[4].aux).map(r => r[4].f))) {
    const d = c.digis[n].data, k = d.join(); if (!digiAt.has(k)) { digiAt.set(k, pool.base + digi.length); for (const v of d) digi.push(v); } m.set(n, digiAt.get(k)); } return n => m.get(n); });
  pool.base += digi.length;
  songs.forEach((s, i) => {
    const c = caps[i], before = pool.b.length;
    for (let ch = 0; ch < 5; ch++) {
      const start = pool.base + pool.b.length; pool.events(toEvents(c.rows.slice(0, c.loop), ch, addrs[i]));
      const loop = pool.base + pool.b.length; pool.events(toEvents(c.rows.slice(c.loop), ch, addrs[i])); pool.b.push(0);
      tab.push(start & 255, start >> 8, loop & 255, loop >> 8);
    }
    const own = buildFx(fxOpt, c.samples); tab.push(own.route[1], own.modeVol[1], ...new Array(10).fill(0)); info.push({ song: s, frames: c.rows.length, loop: c.loop, kind: c.kind, bytes: pool.b.length - before });
  });
  const image = Uint8Array.from([...code, ...tab, ...digi, ...pool.b]), end = ORG + image.length;
  if (end > TOP) { const e = new Error(`Får inte plats: ${end - TOP} byte för mycket`); e.tooBig = true; e.info = info; throw e; }
  return { image, load: ORG, init: sym.init, play: sym.play, sym, N, sid2, info, addrs, digiBytes: digi.length, end, songs: songs.length };
}

export function toSid(nsf, img, start = 0) {
  const h = new Uint8Array(0x7c), w = (o, v) => { h[o] = v >> 8; h[o + 1] = v; };
  const str = (o, s) => { for (let i = 0; i < Math.min(31, s.length); i++) h[o + i] = s.charCodeAt(i); };
  str(0, 'PSID'); w(4, 3); w(6, 0x7c); w(8, 0); w(10, img.init); w(12, img.play); w(14, img.songs); w(16, start + 1);
  h.fill(255, 0x12, 0x16); // CIA-timer för alla låtar
  str(0x16, nsf.title); str(0x36, nsf.artist); str(0x56, nsf.copyright);
  w(0x76, 1 << 2 | 1 << 4 | 1 << 6); // PAL, 6581 för båda chippen
  h[0x78] = 4; h[0x79] = 4; // $0400-$07ff är ledigt för spelarens drivrutin
  h[0x7a] = img.sid2 >> 4 & 255;
  return Uint8Array.from([...h, ...toPrg(img)]);
}
export const toPrg = img => Uint8Array.from([img.load & 255, img.load >> 8, ...img.image]);
