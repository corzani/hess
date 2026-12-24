import { createServer, type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { WebSocketServer } from 'ws';
import { openSession } from '../../core/session.ts';
import { Manager } from '../../core/manager.ts';
import { Registry } from '../../core/registry.ts';
import { killAll } from './process.ts';
import { setLang } from '../../shared/i18n.ts';

/** The browser version: page from dist/web, data in data/, development engines from engines.json. */
const ROOT = resolve(import.meta.dirname, '../..');
const DIST = join(ROOT, 'dist/web');
const PORT = Number(process.env.PORT ?? 5180);
const DEV = process.argv.includes('--dev');

const reg = new Registry(process.env.CHESS_DATA ?? join(ROOT, 'data'), join(ROOT, 'engines.json'));
const mgr = new Manager(reg);
// The app's own engines follow the app: updated before the game picker (the page shows it).
void mgr.updateOurs();

// The server launches executables: it answers only this machine and only its own page.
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
  catch { res.writeHead(400).end(); return; } // e.g. "/%E0%A4%A": without this the server would crash
  const file = resolve(DIST, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(DIST + sep)) { res.writeHead(404).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end('Not found. Did you run "npm run build"?'); }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
http.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url ?? '', 'http://localhost');
  if (!trusted(req) || url.pathname !== '/ws') { sock.destroy(); return; }
  // The page says its language: the core's messages (errors, the engine manager) come out in it. The last page opened wins.
  setLang(url.searchParams.get('lang'));
  wss.handleUpgrade(req, sock, head, ws => {
    const session = openSession(reg, mgr, m => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); });
    ws.on('message', raw => { try { session.receive(JSON.parse(String(raw))); } catch { /* not JSON */ } });
    ws.on('close', () => session.close());
  });
});

for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { void killAll().then(() => process.exit(0)); });
http.listen(PORT, '127.0.0.1', () => console.log(`Ready: http://localhost:${PORT}`));
