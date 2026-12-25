// Liten lokal server: spelaren, källkoden till ljudmotorn och filerna i NSF/.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const root = dirname(fileURLToPath(import.meta.url)), port = +process.env.PORT || 6581;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.nsf': 'application/octet-stream' };
const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(302, { location: '/web/' }); return res.end(); }
    if (path === '/api/list') {
      const files = (await readdir(join(root, 'NSF'), { recursive: true }).catch(() => [])).map(f => f.replaceAll('\\', '/')).filter(f => /\.nsf$/i.test(f)).sort((a, b) => a.localeCompare(b, 'sv'));
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(files));
    }
    const file = join(root, path === '/web/' ? 'web/index.html' : path);
    if (!['web', 'src', 'NSF'].some(d => file.startsWith(join(root, d) + sep))) throw 0;
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(data);
  } catch { res.writeHead(404); res.end('Not found'); }
});
const url = `http://localhost:${port}/`, open = () => process.argv.includes('--open') && exec(process.platform === 'win32' ? `start "" "${url}"` : `${process.platform === 'darwin' ? 'open' : 'xdg-open'} "${url}"`, () => {});
server.on('error', e => { if (e.code === 'EADDRINUSE') { console.log(`Port ${port} is already in use, the player is probably running: ${url}`); open(); } else throw e; });
server.listen(port, '127.0.0.1', () => { console.log(`NSF2SID: ${url}  (close this window or press Ctrl+C to quit)`); open(); });
