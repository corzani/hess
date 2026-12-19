import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { ENGINES, siblings, type Release } from '../core/catalog.ts';
import { Manager } from '../core/manager.ts';
import { FAIRY_ELO, strengthOf } from '../core/opponent.ts';
import { Registry } from '../core/registry.ts';
import { LICHESS } from '../shared/games/lichess.ts';
import { FAIRY } from '../shared/games/fairy.ts';
import { fake, logOf, make7z, posix, script, serve, sleep, tmp, until, writeExe } from './support/util.ts';

const linux = (...flags: string[]) => ({ platform: 'linux', arch: 'x64', flags: new Set(flags) });
const sha = (b: Buffer) => 'sha256:' + createHash('sha256').update(b).digest('hex');
const release = (tag: string, base: string, files: Record<string, Buffer>, digest: (b: Buffer) => string | null = sha): Release =>
  ({ tag_name: tag, draft: false, prerelease: false, assets: Object.entries(files).map(([name, b]) => ({ name, size: b.length, digest: digest(b), browser_download_url: `${base}/${name}` })) });
const files = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
const byPath = (f: Record<string, Buffer>) => Object.fromEntries(Object.entries(f).map(([k, v]) => ['/' + k, v]));
/** Nessun test può uscire in rete: tutto ciò che non è locale passa di qui. */
const net = (t: { after(f: () => void): void }, reply: (url: string) => Response | Promise<Response>) => {
  const real = globalThis.fetch, calls: string[] = [];
  const m = mock.method(globalThis, 'fetch', (u: string | URL, i?: RequestInit) => String(u).startsWith('http://127.0.0.1') ? real(u, i) : (calls.push(String(u)), Promise.resolve(reply(String(u)))));
  t.after(() => m.mock.restore());
  return calls;
};

test('variante che questa CPU non regge: muore al collaudo e si passa alla successiva', { skip: !posix }, async () => {
  const f = files({ 'reckless-linux-avx2': '#!/bin/sh\nkill -ILL $$\n', 'reckless-linux-generic': script('Reckless 0.9.0') }), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux('avx2'), { reckless: [release('v0.9.0', s.url, f)] });
  await m.install('reckless');
  assert.deepEqual(m.state().tasks, []);
  assert.deepEqual(s.hits, ['/reckless-linux-avx2', '/reckless-linux-generic']);
  const e = reg.data.engines[0];
  assert.deepEqual([e.name, e.version, e.source], ['Reckless 0.9.0', '0.9.0', 'reckless']); assert.ok(reg.available(e) && reg.owns(e.path));
  assert.deepEqual(readdirSync(join(reg.dir, 'tmp')), [], 'temporanei puliti');
  s.close();
});
test('file senza firma o manomesso: non si installa nulla, e si può riprovare', { skip: !posix }, async () => {
  const f = files({ 'reckless-linux-generic': script('Reckless 0.9.0') }), s = await serve(byPath(f));
  const tested = { reckless: [release('v0.9.0', s.url, f, () => null)] }, reg = new Registry(tmp()), m = new Manager(reg, linux(), tested);
  await m.install('reckless');
  assert.match(m.state().tasks[0].error!, /firma SHA-256/); assert.equal(s.hits.length, 0, 'nemmeno scaricato');
  tested.reckless = [release('v0.9.0', s.url, f, () => 'sha256:' + '0'.repeat(64))];
  await m.install('reckless');
  assert.match(m.state().tasks[0].error!, /non corrisponde/); assert.equal(reg.data.engines.length, 0);
  tested.reckless = [release('v0.9.0', s.url, f)];
  await m.install('reckless');
  assert.deepEqual(m.state().tasks, []); assert.equal(reg.data.engines.length, 1);
  s.close();
});
test('annullare a metà non lascia tracce; due clic fanno un solo download', { skip: !posix }, async () => {
  const f = files({ 'reckless-linux-generic': script('Reckless 0.9.0', '--slow', '400') }), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { reckless: [release('v0.9.0', s.url, f)] });
  const p = m.install('reckless'); await m.install('reckless');
  await until(() => m.state().tasks[0]?.phase === 'Collaudo', 'collaudo'); m.cancel('reckless'); await p;
  assert.equal(s.hits.length, 1); assert.deepEqual(m.state().tasks, []); assert.equal(reg.data.engines.length, 0);
  assert.deepEqual(readdirSync(join(reg.dir, 'tmp')), []);
  s.close();
});
test('rimuovere cancella i file scaricati dall\'app', { skip: !posix }, async () => {
  const f = files({ 'reckless-linux-generic': script('Reckless 0.9.0') }), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { reckless: [release('v0.9.0', s.url, f)] });
  await m.install('reckless'); const path = reg.abs(reg.data.engines[0].path);
  m.remove('reckless'); assert.equal(reg.data.engines.length, 0);
  await until(() => !existsSync(path), 'file cancellato'); assert.ok(existsSync(join(reg.dir, 'motori.json')));
  s.close();
});
test('un motore tuo non viene mai cancellato dal disco, nemmeno se sta nella cartella dati', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux()); mkdirSync(join(reg.dir, 'mio'));
  const file = writeExe(join(reg.dir, 'mio', 'motore'), script('Mio 1'));
  await m.addCustom(file); assert.equal(reg.data.engines[0].name, 'Mio 1');
  m.remove(reg.data.engines[0].id); await sleep(1500); // la cancellazione vera aspetta 1,2 s
  assert.ok(existsSync(file));
});
test('reti: senza lc0 si dice cosa manca; Maia gioca d\'istinto; togliendo Leela spariscono', { skip: !posix }, async t => {
  const good = gzipSync(Buffer.concat([Buffer.from([0x0d, 0xc0, 1, 0, 0]), Buffer.alloc(100)]));
  const calls = net(t, u => new Response(u.includes('maia') ? good : '<html>errore</html>'));
  const reg = new Registry(tmp()), m = new Manager(reg, linux()), log = join(reg.dir, 'log');
  await m.addNet('maia-1500'); assert.match(m.state().tasks[0].error!, /lc0/); assert.equal(calls.length, 0);
  await m.addCustom(writeExe(join(reg.dir, 'lc0'), script('Lc0 v0.32.1', '--weights', '--log', log)));
  await m.addNet('maia-1500'); await m.addNet('t1-256');
  assert.match(m.state().tasks.find(x => x.id === 't1-256')!.error!, /rete/);
  const e = reg.data.engines[0];
  assert.deepEqual([reg.data.engines.length, e.name, e.nodes, e.net], [1, 'Maia 1500', 1, 'maia-1500']);
  assert.ok(logOf(log).some(l => l.startsWith('setoption name WeightsFile value ')), 'collaudata con la sua rete');
  const net1 = reg.abs(e.options!.WeightsFile); assert.ok(existsSync(net1));
  m.remove('lc0'); assert.equal(reg.data.engines.length, 0);
  await until(() => !existsSync(net1), 'rete cancellata'); assert.ok(existsSync(join(reg.dir, 'lc0')), 'il tuo lc0 resta');
});
test('cinque reti chieste insieme su un sistema senza Leela: Leela si scarica una volta sola', { skip: !posix }, async t => {
  const exe = Buffer.from(script('Lc0 v0.32.0', '--maia')), f = { 'lc0-v0.32.0-macos_12.6.1': exe }, s = await serve(byPath(f));
  net(t, () => new Response(gzipSync(Buffer.concat([Buffer.from([0x0d, 0xc0, 1, 0, 0]), Buffer.alloc(100)]))));
  const reg = new Registry(tmp()), m = new Manager(reg, { platform: 'darwin', arch: 'arm64', flags: null }, { lc0: [release('v0.32.0', s.url, f)] });
  await Promise.all([1100, 1300, 1500, 1700, 1900].map(e => m.addNet(`maia-${e}`)));
  assert.deepEqual(m.state().tasks, []); assert.equal(s.hits.length, 1); assert.equal(reg.data.engines.length, 5);
  assert.ok(reg.data.engines.every(e => reg.available(e)));
  s.close();
});
test('GitHub: si chiede una volta, poi vale la cache su disco; le prerelease non contano', async t => {
  const calls = net(t, u => Response.json([{ ...release('x_99', '', { x: Buffer.from('1') }), prerelease: true }, u.includes('Stockfish') ? release('sf_20', 'http://x', { 'stockfish-linux-x86-64-universal.tar.gz': Buffer.from('1') }) : release('v0', '', {})]));
  const reg = new Registry(tmp()), m = new Manager(reg, linux('avx2', 'bmi2'));
  await m.refresh(); const n = calls.length;
  assert.ok(n > 0 && calls.every(u => u.startsWith('https://api.github.com/repos/')));
  await m.refresh();
  const again = new Manager(reg, linux('avx2', 'bmi2')); await again.refresh();
  assert.equal(calls.length, n, 'nessuna richiesta in più, nemmeno riaprendo l\'app');
  const b = again.state().engines.find(e => e.id === 'stockfish')!.builds[0];
  assert.deepEqual([b.version, b.newer], ['19', '20']);
});
test('GitHub irraggiungibile o al limite: lo si dice, e la versione provata resta installabile', async t => {
  let mode = 0; net(t, () => { if (mode === 0) throw new TypeError('fetch failed'); return new Response('', { status: mode }); });
  const m = new Manager(new Registry(tmp()), linux());
  for (const [s, re] of [[0, /non è raggiungibile/], [403, /limite temporaneo/], [429, /limite temporaneo/], [500, /ha risposto 500/]] as const) {
    mode = s; await m.refresh();
    assert.match(m.state().offline, re); assert.equal(m.state().checking, false);
    assert.equal(m.state().engines.find(e => e.id === 'stockfish')!.builds[0].version, '19');
  }
});
test('cache delle versioni rovinata: si riparte da zero', () => {
  for (const text of ['{', 'null', '{"a":1}', '[1,2]']) {
    const reg = new Registry(tmp()); writeFileSync(join(reg.dir, 'versioni.json'), text);
    assert.equal(new Manager(reg, linux()).state().engines.length, ENGINES.length, text);
  }
});
test('impostazioni: limiti rispettati, predefinite non salvate, sconosciute ignorate, ripristino', async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux()); reg.put(fake('sf'));
  const set = (name: string, value: string | null) => m.configure({ t: 'mgr-config', id: 'sf', option: { name, value } }), e = () => reg.data.engines[0];
  set('UCI_Elo', '1500'); assert.equal(e().options, undefined, 'prima di conoscere le opzioni non si tocca nulla');
  await m.loadOptions('sf');
  assert.deepEqual(m.state().entries[0].options!.map(o => o.name), ['UCI_LimitStrength', 'UCI_Elo', 'Style', 'SyzygyPath']);
  set('UCI_Elo', '9999'); set('Style', 'Risky'); set('Style2', 'x'); set('SyzygyPath', 'a\nquit'); set('UCI_LimitStrength', 'forse');
  assert.deepEqual(e().options, { UCI_Elo: '3190', Style: 'Risky' });
  set('UCI_Elo', '1320'); set('Style', null); assert.deepEqual(e().options, {});
  m.configure({ t: 'mgr-config', id: 'sf', threads: 99999, hash: 1 }); assert.deepEqual([e().threads, e().hash], [availableParallelism(), 16]);
  m.configure({ t: 'mgr-config', id: 'sf', threads: null }); assert.equal(e().threads, undefined);
  m.configure({ t: 'mgr-config', id: 'fantasma', threads: 2 });
  set('Style', 'Risky'); m.resetConfig('sf'); assert.deepEqual([e().hash, e().options], [undefined, undefined]);
  m.settings(0, 1e9); assert.deepEqual([reg.data.threads, reg.data.hash], [1, 65536]);
  m.settings(NaN, NaN); assert.deepEqual([reg.data.threads, reg.data.hash], [1, 256]);
  assert.deepEqual(JSON.parse(readFileSync(join(reg.dir, 'motori.json'), 'utf8')).hash, 256);
});
test('motore che non risponde quando se ne apre la scheda: errore nella scheda, non un blocco', async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux());
  reg.put({ id: 'x', name: 'X', path: process.execPath, args: ['-e', 'process.exit(1)'] });
  await m.loadOptions('x'); await sleep(0);
  assert.match(m.state().entries[0].optionsError!, /uscito con codice 1/);
});
test('Pikafish da un archivio 7z per tutti i sistemi: l\'eseguibile giusto, la rete accanto, e lo xiangqi come gioco', { skip: !posix }, async () => {
  const z = await make7z({
    'Pikafish-Linux-x86-64-universal': script('Pikafish 2026-09-06', '--ranks0'),
    'Pikafish-MacOS-universal': '#!/bin/sh\nexit 1\n', 'Pikafish-Windows-x86-64-universal.exe': 'x', 'pikafish.nnue': 'rete',
  });
  const f = { 'Pikafish.2026-09-06.7z': z }, s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { pikafish: [release('Pikafish-2026-09-06', s.url, f)] });
  assert.equal(m.state().engines.find(e => e.id === 'pikafish')!.game, 'xiangqi');
  await m.install('pikafish');
  assert.deepEqual(m.state().tasks, []);
  const e = reg.data.engines[0];
  assert.deepEqual([e.name, e.version, e.game, e.dialect], ['Pikafish 2026-09-06', '2026-09-06', 'xiangqi', { ranksFromZero: true }]);
  assert.match(e.path, /Pikafish-Linux-x86-64-universal$/);
  assert.equal(readFileSync(join(reg.abs(e.path), '..', 'pikafish.nnue'), 'utf8'), 'rete');
  assert.equal(m.state().entries[0].game, 'xiangqi');
  s.close();
});
test('Fairy-Stockfish: senza UCI_Variant non saprebbe giocare a xiangqi; il collaudo la imposta e controlla la mossa', { skip: !posix }, async () => {
  const f = files({ 'fairy-stockfish-largeboard_x86-64': script('Fairy-Stockfish 14.0.1 XQ', '--variants') }), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { fairy: [release('fairy_sf_14_0_1_xq', s.url, f)] });
  await m.install('fairy');
  assert.deepEqual(m.state().tasks, []);
  const e = reg.data.engines[0];
  assert.deepEqual([e.version, e.game, e.dialect], ['14.0.1', 'xiangqi', { variant: 'xiangqi' }]);
  s.close();
});
test('collaudo dello xiangqi: un motore che risponde con traverse sbagliate non viene installato', { skip: !posix }, async () => {
  // Conta le traverse da 1 mentre l'app, per Pikafish, si aspetta da 0: la mossa arriva spostata e non è legale.
  const z = await make7z({ 'Pikafish-Linux-x86-64-universal': script('Pikafish finto') });
  const f = { 'Pikafish.2026-09-06.7z': z }, s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { pikafish: [release('Pikafish-2026-09-06', s.url, f)] });
  await m.install('pikafish');
  assert.match(m.state().tasks[0].error!, /mossa valida/); assert.equal(reg.data.engines.length, 0);
  s.close();
});
test('Pikafish aggiunto dal disco: riconosciuto dal nome, diventa un motore di xiangqi', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux());
  await m.addCustom(writeExe(join(reg.dir, 'pikafish'), script('Pikafish 2026-09-06', '--ranks0')));
  assert.deepEqual(m.state().tasks, []);
  assert.deepEqual([reg.data.engines[0].game, reg.data.engines[0].dialect], ['xiangqi', { ranksFromZero: true }]);
});
test('Fairy-Stockfish per xiangqi, shogi e varianti degli scacchi: un solo file, scaricato una volta, installato per tutti', { skip: !posix }, async () => {
  const f = files({ 'fairy-stockfish-largeboard_x86-64': script('Fairy-Stockfish 14.0.1 XQ', '--variants') }), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { fairy: [release('fairy_sf_14_0_1_xq', s.url, f)] });
  // Le versioni provate dello shogi sono quelle della voce dello xiangqi.
  assert.equal(m.state().engines.find(e => e.id === 'fairy-shogi')!.builds[0].version, '14.0.1');
  await m.install('fairy-shogi');
  assert.deepEqual(m.state().tasks, []);
  assert.equal(s.hits.length, 1, 'scaricato una volta');
  const [x, sh] = ['fairy', 'fairy-shogi'].map(id => reg.data.engines.find(e => e.id === id)!);
  assert.deepEqual([x.game, x.dialect, sh.game, sh.dialect], ['xiangqi', { variant: 'xiangqi' }, 'shogi', { variant: 'shogi' }]);
  assert.equal(x.path, sh.path);
  assert.deepEqual([strengthOf(x), strengthOf(sh)], [FAIRY_ELO, FAIRY_ELO], 'livelli di forza in tutti e due i giochi');
  assert.deepEqual(m.state().engines.filter(e => e.id.startsWith('fairy')).map(e => e.installed?.vs), Array(2 + LICHESS.length + FAIRY.length).fill('tested'));
  assert.deepEqual(reg.data.engines.filter(e => e.id.startsWith('fairy-') && e.id !== 'fairy-shogi').map(e => [e.game, e.dialect?.variant, e.path === x.path]), [...LICHESS.map(v => [v, v, true]), ...FAIRY.map(v => [v.id, v.variant, true])]);
  // Tolto per lo shogi, il file resta per gli altri; tolto da tutti, se ne va.
  m.remove('fairy-shogi'); await sleep(1500);
  assert.ok(reg.available(x)); assert.equal(reg.data.engines.length, 1 + LICHESS.length + FAIRY.length);
  // Reinstallato per lo shogi: niente download, si riusa il file dello xiangqi.
  await m.install('fairy-shogi');
  assert.equal(s.hits.length, 1); assert.equal(reg.data.engines.find(e => e.id === 'fairy-shogi')!.path, x.path);
  for (const e of [...reg.data.engines]) m.remove(e.id);
  await sleep(1500);
  assert.ok(!existsSync(reg.abs(x.path)));
});
test('Fairy-Stockfish installato due volte (prima della condivisione): all\'avvio resta un file solo', { skip: !posix }, () => {
  const reg = new Registry(tmp()), exe = (d: string) => writeExe(join(mkdirSync(join(reg.dir, 'engines', d), { recursive: true })!, 'fairy-stockfish'), script('Fairy-Stockfish 14.0.1 XQ', '--variants'));
  const a = exe('fairy-14.0.1-aaa'), b = exe('fairy-shogi-14.0.1-bbb');
  reg.put({ id: 'fairy', name: 'F', path: reg.rel(a), source: 'fairy', version: '14.0.1', build: 'auto', game: 'xiangqi', dialect: { variant: 'xiangqi' } });
  reg.put({ id: 'fairy-shogi', name: 'F', path: reg.rel(b), source: 'fairy-shogi', version: '14.0.1', build: 'auto', game: 'shogi', dialect: { variant: 'shogi' }, threads: 3 });
  const m = new Manager(reg, linux(), {});
  const sh = reg.data.engines.find(e => e.id === 'fairy-shogi')!;
  assert.equal(sh.path, reg.rel(a)); assert.equal(sh.threads, 3, 'le impostazioni restano');
  return sleep(1500).then(() => { assert.ok(existsSync(a)); assert.ok(!existsSync(b)); m.removeAllListeners(); });
});
test('un file usato da più voci non si cancella finché una lo usa: anche aggiornando una sola voce', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), a = writeExe(join(mkdirSync(join(reg.dir, 'engines', 'fairy-14.0.0-aaa'), { recursive: true })!, 'fairy-stockfish'), script('Fairy-Stockfish 14.0.0', '--variants'));
  reg.put({ id: 'fairy', name: 'F', path: reg.rel(a), source: 'fairy', version: '14.0.0', build: 'auto', game: 'xiangqi', dialect: { variant: 'xiangqi' } });
  reg.put({ id: 'fairy-shogi', name: 'F', path: reg.rel(a), source: 'fairy-shogi', version: '14.0.0', build: 'auto', game: 'shogi', dialect: { variant: 'shogi' } });
  const f = files({ 'fairy-stockfish-largeboard_x86-64': script('Fairy-Stockfish 14.0.1 XQ', '--variants') }), s = await serve(byPath(f));
  const m = new Manager(reg, linux(), { fairy: [release('fairy_sf_14_0_1_xq', s.url, f)] });
  await m.install('fairy');
  // L'aggiornamento vale per tutti e due i giochi; solo allora la vecchia cartella se ne va.
  assert.deepEqual(reg.data.engines.map(e => e.version), Array(2 + LICHESS.length + FAIRY.length).fill('14.0.1'), 'anche le varianti degli scacchi, che usano lo stesso file');
  await sleep(1500);
  assert.ok(!existsSync(a));
  m.remove('fairy-shogi'); await sleep(1500);
  assert.ok(reg.available(reg.data.engines[0]));
});
test('Fairy-Stockfish già installato: i giochi nuovi che usano lo stesso file risultano installati all\'avvio, senza scaricare; tolto apposta, non torna', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), a = writeExe(join(mkdirSync(join(reg.dir, 'engines', 'fairy-14.0.1-aaa'), { recursive: true })!, 'fairy-stockfish'), script('Fairy-Stockfish 14.0.1 XQ', '--variants'));
  // Come chi l'aveva installato per xiangqi e shogi prima che esistessero le varianti degli scacchi.
  reg.put({ id: 'fairy', name: 'Fairy-Stockfish 14.0.1 XQ', path: reg.rel(a), source: 'fairy', version: '14.0.1', build: 'auto', game: 'xiangqi', dialect: { variant: 'xiangqi' } });
  reg.put({ id: 'fairy-shogi', name: 'Fairy-Stockfish 14.0.1 XQ', path: reg.rel(a), source: 'fairy-shogi', version: '14.0.1', build: 'auto', game: 'shogi', dialect: { variant: 'shogi' } });
  const m = new Manager(reg, linux(), {});
  // Tutti i giochi che usano Fairy-Stockfish: varianti di Lichess, scacchi grandi e le altre.
  for (const [id, game, variant] of [...LICHESS.map(v => [v, v, v]), ...FAIRY.map(v => [v.id, v.id, v.variant])]) {
    const e = reg.data.engines.find(x => x.id === `fairy-${id}`);
    assert.ok(e, id);
    assert.deepEqual([e.path, e.version, e.game, e.dialect, reg.available(e)], [reg.rel(a), '14.0.1', game, { variant }, true], id);
  }
  assert.equal(reg.data.engines.length, siblings(ENGINES.find(c => c.id === 'fairy')!).length, 'una voce per ogni gioco, tutte sullo stesso file');
  for (const e of m.state().engines.filter(x => x.id.startsWith('fairy'))) assert.equal(e.installed?.version, '14.0.1', `${e.id}: risulta installato, niente da scaricare`);
  assert.equal(m.state().engines.find(e => e.id === 'fairy-crazyhouse')!.installed?.version, '14.0.1');
  // Tolto dall'atomica: riaprendo l'app non ricompare, e il file resta per gli altri.
  m.remove('fairy-atomic'); await sleep(1500);
  assert.ok(existsSync(a));
  const again = new Manager(reg, linux(), {});
  assert.equal(reg.data.engines.some(e => e.id === 'fairy-atomic'), false);
  assert.equal(again.state().engines.find(e => e.id === 'fairy-atomic')!.installed, undefined);
  m.removeAllListeners(); again.removeAllListeners();
});
