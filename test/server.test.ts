import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import type { ServerMsg } from '../shared/types.ts';
import { START, alive, fake, tmp, until } from './support/util.ts';

const root = fileURLToPath(new URL('..', import.meta.url)), built = existsSync(join(root, 'dist/web/index.html'));
let srv: ChildProcess, port = 0, log = '';
before(async () => {
  const probe = createServer().listen(0, '127.0.0.1'); await new Promise(r => probe.once('listening', r));
  port = (probe.address() as AddressInfo).port; await new Promise(r => probe.close(r));
  const dir = tmp(); log = join(dir, 'log');
  writeFileSync(join(dir, 'motori.json'), JSON.stringify({ threads: 2, hash: 32, engines: [{ ...fake('sf', 'Stockfish 19', '--log', log), slot: 1 }] }));
  srv = spawn(process.execPath, [join(root, 'host/node/main.ts')], { env: { ...process.env, PORT: String(port), CHESS_DATA: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; srv.stdout!.on('data', d => (out += d));
  await until(() => out.includes('Pronto'), 'server pronto', 15000);
});
after(() => { srv?.kill('SIGKILL'); });

const get = (path: string, headers: Record<string, string> = {}) => new Promise<{ status: number; type?: string; body: string }>((ok, ko) =>
  request({ host: '127.0.0.1', port, path, headers: { host: `localhost:${port}`, ...headers } }, r => { let body = ''; r.on('data', d => (body += d)).on('end', () => ok({ status: r.statusCode!, type: r.headers['content-type'], body })); }).on('error', ko).end());
const ws = (path: string, o: { origin?: string; headers?: Record<string, string> }) => new WebSocket(`ws://127.0.0.1:${port}${path}`, { ...o, headers: { host: `localhost:${port}`, ...o.headers } });
const refused = (w: WebSocket) => new Promise<boolean>(r => { w.on('open', () => { w.close(); r(false); }); w.on('error', () => r(true)); });

test('serve la pagina', { skip: !built && 'manca dist/web/: npm run build' }, async () => {
  const r = await get('/');
  assert.equal(r.status, 200); assert.match(r.type!, /text\/html/); assert.match(r.body, /<script/);
});
test('un altro sito non può parlare col server (Host e Origin estranei)', async () => {
  assert.equal((await get('/', { host: 'evil.example' })).status, 403);
  assert.equal((await get('/', { origin: 'https://evil.example' })).status, 403);
  assert.ok(await refused(ws('/ws', { origin: 'https://evil.example' })));
  assert.ok(await refused(ws('/ws', { headers: { host: 'evil.example' } })));
  assert.ok(await refused(ws('/altro', { origin: `http://localhost:${port}` })));
});
test('non si esce dalla cartella della pagina, e un indirizzo malformato non abbatte il server', async () => {
  for (const p of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/%2e%2e/etc/passwd', '/..%5cpackage.json', '/manca.js']) {
    const r = await get(p); assert.equal(r.status, 404, p); assert.doesNotMatch(r.body, /chess-gui/);
  }
  assert.ok((await get('/%E0%A4%A').catch(() => ({ status: 0 }))).status >= 400);
  assert.notEqual((await get('/')).status, 0, 'ancora vivo');
});
test('WebSocket: saluto, analisi, spazzatura ignorata, e alla chiusura nessun motore resta acceso', async () => {
  const w = ws('/ws', { origin: `http://localhost:${port}` }), got: ServerMsg[] = [];
  w.on('message', d => got.push(JSON.parse(String(d))));
  await until(() => got.some(m => m.t === 'hello'), 'saluto');
  w.send('{non json'); w.send('null'); w.send('{"t":"boh"}');
  w.send(JSON.stringify({ t: 'analyse', job: 1, fen: START, moves: [], engines: ['sf'], multipv: 2, movetime: null }));
  await until(() => got.some(m => m.t === 'snap'), 'analisi');
  assert.equal(alive(log).length, 1);
  w.close();
  await until(() => !alive(log).length, 'motore chiuso');
});
test('SIGTERM: il server esce e porta con sé i motori', { skip: process.platform === 'win32' }, async () => {
  const w = ws('/ws', { origin: `http://localhost:${port}` }); 
  await new Promise((r, ko) => { w.once('open', r); w.once('error', ko); });
  w.send(JSON.stringify({ t: 'analyse', job: 1, fen: START, moves: [], engines: ['sf'], multipv: 2, movetime: null }));
  await until(() => alive(log).length === 1, 'motore acceso');
  srv.kill('SIGTERM');
  await until(() => srv.exitCode === 0, 'server uscito'); assert.equal(alive(log).length, 0);
});
