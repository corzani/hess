import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, join } from 'node:path';
import { download, unpack } from '../host/node/download.ts';
import { posix, serve, sleep, tmp, zip } from './support/util.ts';

const o = () => ({ signal: new AbortController().signal, progress() {} });

test('progresso fino in fondo, e file identico', async () => {
  const body = Buffer.alloc(300_000, 'x'), s = await serve({ '/f': body }), f = join(tmp(), 'f'), seen: [number, number][] = [];
  await download(s.url + '/f', f, { ...o(), progress: (d, t) => seen.push([d, t]) });
  assert.deepEqual(seen.at(-1), [300_000, 300_000]); assert.ok(readFileSync(f).equals(body));
  s.close();
});
test('404, connessione troncata e server spento danno errore', async () => {
  const s = await serve({}); await assert.rejects(download(s.url + '/manca', join(tmp(), 'f'), o()), /404/); s.close();
  const t = createServer((_q, r) => { r.writeHead(200, { 'content-length': '1000' }); r.write('poco'); setTimeout(() => r.destroy(), 20); }).listen(0, '127.0.0.1');
  await new Promise(r => t.once('listening', r));
  const url = `http://127.0.0.1:${(t.address() as AddressInfo).port}/`;
  await assert.rejects(download(url, join(tmp(), 'f'), o()));
  t.close(); t.closeAllConnections(); await sleep(20);
  await assert.rejects(download(url, join(tmp(), 'f'), o()));
});
test('annullare interrompe subito', async () => {
  const t = createServer((_q, r) => { r.writeHead(200, { 'content-length': '1000' }); r.write('poco'); }).listen(0, '127.0.0.1');
  await new Promise(r => t.once('listening', r));
  const ac = new AbortController(), t0 = Date.now(); setTimeout(() => ac.abort(), 50);
  await assert.rejects(download(`http://127.0.0.1:${(t.address() as AddressInfo).port}/`, join(tmp(), 'f'), { signal: ac.signal, progress() {} }), { name: 'AbortError' });
  assert.ok(Date.now() - t0 < 2000);
  t.close(); t.closeAllConnections();
});
test('zip di Windows: trova l\'eseguibile anche in una sottocartella', async () => {
  const d = tmp(), f = join(d, 'z'); writeFileSync(f, zip({ 'stockfish/README.md': 'x', 'stockfish/stockfish-windows.exe': 'MZ', 'stockfish/src/stockfish.cpp': 'x' }));
  const exe = await unpack(f, 'stockfish-windows.zip', join(d, 'x'), /^stockfish[^/]*$/, true);
  assert.equal(basename(exe), 'stockfish-windows.exe'); assert.equal(readFileSync(exe, 'utf8'), 'MZ');
});
test('zip ostile o rotto: rifiutato, e non scrive fuori dalla cartella', async () => {
  for (const name of ['../fuori.exe', 'a/../../fuori.exe', '/fuori.exe']) {
    const d = tmp(), f = join(d, 'z'); writeFileSync(f, zip({ [name]: 'MZ' }));
    await assert.rejects(unpack(f, 'a.zip', join(d, 'x'), /fuori/, true), name);
    assert.ok(!existsSync(join(d, 'fuori.exe')) && !existsSync('/fuori.exe'));
  }
  const d = tmp(), f = join(d, 'z'); writeFileSync(f, 'non sono uno zip');
  await assert.rejects(unpack(f, 'a.zip', join(d, 'x'), /x/, true));
});
test('tar.gz e binario nudo: eseguibili alla fine, documenti e collegamenti ignorati', { skip: !posix }, async () => {
  const d = tmp(), src = join(d, 's', 'stockfish'); mkdirSync(src, { recursive: true });
  writeFileSync(join(src, 'stockfish-linux'), 'bin'); writeFileSync(join(src, 'stockfish.md'), 'doc'); execFileSync('ln', ['-s', '/etc/passwd', join(src, 'stockfish')]);
  execFileSync('tar', ['czf', join(d, 'a'), '-C', join(d, 's'), 'stockfish']);
  const exe = await unpack(join(d, 'a'), 'sf.tar.gz', join(d, 'x'), /^stockfish/, false);
  assert.equal(basename(exe), 'stockfish-linux'); assert.ok(statSync(exe).mode & 0o100);
  assert.ok(!existsSync(join(d, 'x', 'stockfish', 'stockfish')), 'niente collegamenti simbolici');
  writeFileSync(join(d, 'b'), 'bin');
  const bare = await unpack(join(d, 'b'), 'reckless-linux-avx2', join(d, 'y'), /^reckless/, false);
  assert.ok(statSync(bare).mode & 0o100);
});
test('archivio senza il motore dentro: errore chiaro', async () => {
  const d = tmp(), f = join(d, 'z'); writeFileSync(f, zip({ 'leggimi.txt': 'x' }));
  await assert.rejects(unpack(f, 'a.zip', join(d, 'x'), /^stockfish/, true), /eseguibile non trovato/);
});
test('7z (come Pikafish): si estrae, la rete resta accanto al motore, e niente esce dalla cartella', async () => {
  const d = tmp(), fx = join(import.meta.dirname, 'fixtures');
  const exe = await unpack(join(fx, 'buono.7z'), 'Pikafish.2026-09-06.7z', join(d, 'x'), /^pikafish$/, false);
  assert.equal(exe, join(d, 'x', 'pf', 'pikafish'));
  assert.equal(readFileSync(exe, 'utf8'), 'ciao'); assert.equal(readFileSync(join(d, 'x', 'pf', 'pikafish.nnue'), 'utf8'), 'rete');
  if (posix) assert.ok(statSync(exe).mode & 0o100);
  // Un nome con "../": 7-Zip lo riporta dentro, o l'archivio viene rifiutato; fuori non si scrive mai.
  await unpack(join(fx, 'fuori.7z'), 'a.7z', join(d, 'y', 'z'), /fuori/, false).catch(() => {});
  assert.ok(!existsSync(join(d, 'y', 'fuori')) && !existsSync(join(d, 'fuori')));
  writeFileSync(join(d, 'rotto'), 'non un archivio');
  await assert.rejects(unpack(join(d, 'rotto'), 'a.7z', join(d, 'w'), /x/, false), /archivio non valido/);
});
