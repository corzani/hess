import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { WebSocketServer } from 'ws';
import { openSession } from '../../core/session.ts';
import { Manager } from '../../core/manager.ts';
import { Registry } from '../../core/registry.ts';
import { killAll } from './process.ts';

/** La versione browser: pagina da dist/web, dati in data/, motori di sviluppo da engines.json. */
const ROOT = resolve(import.meta.dirname, '../..');
const DIST = join(ROOT, 'dist/web');
const PORT = Number(process.env.PORT ?? 5180);
const DEV = process.argv.includes('--dev');

const reg = new Registry(process.env.CHESS_DATA ?? join(ROOT, 'data'), join(ROOT, 'engines.json'));
const mgr = new Manager(reg);

// Il server lancia eseguibili: risponde solo a questa macchina e solo alla propria pagina.
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const trusted = (req: IncomingMessage) => {
  if (!HOSTS.has(req.headers.host ?? '')) return false;
  const o = req.headers.origin;
  return o === undefined || [...HOSTS].some(h => o === `http://${h}`);
};

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json',
};
const vite = DEV ? await (await import('vite')).createServer({ root: ROOT, mode: 'browser', server: { middlewareMode: true, ws: false, hmr: false } }) : null;

const http = createServer(async (req, res) => {
  if (!trusted(req)) { res.writeHead(403).end(); return; }
  if (vite) { vite.middlewares(req, res); return; }
  let path: string;
  try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); }
  catch { res.writeHead(400).end(); return; } // es. "/%E0%A4%A": senza questo il server cadrebbe
  const file = resolve(DIST, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(DIST + sep)) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end('Non trovato. Hai eseguito "npm run build"?'); }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
http.on('upgrade', (req, sock, head) => {
  if (!trusted(req) || req.url !== '/ws') { sock.destroy(); return; }
  wss.handleUpgrade(req, sock, head, ws => {
    const session = openSession(reg, mgr, m => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); });
    ws.on('message', raw => { try { session.receive(JSON.parse(String(raw))); } catch { /* non è JSON */ } });
    ws.on('close', () => session.close());
  });
});

for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { void killAll().then(() => process.exit(0)); });
http.listen(PORT, '127.0.0.1', () => console.log(`Pronto: http://localhost:${PORT}`));
