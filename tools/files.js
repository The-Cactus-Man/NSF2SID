// Hittar NSF-filer i NSF/ och undermappar.
import { readdirSync } from 'node:fs';
export const allFiles = () => readdirSync('NSF', { recursive: true }).map(f => 'NSF/' + String(f).replaceAll('\\', '/')).filter(f => /\.nsf$/i.test(f)).sort();
// q = sökväg eller del av den; kortaste träffen vinner ("Mega Man 2" ger inte "Mega Man 2 ...")
export function findFile(q) {
  const f = allFiles(), l = String(q).toLowerCase(), m = f.filter(x => x.toLowerCase().includes(l)).sort((a, b) => a.length - b.length)[0];
  if (!m) throw new Error('Hittar ingen NSF-fil som matchar ' + q); return m;
}
