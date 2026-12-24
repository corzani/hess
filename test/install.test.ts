import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { ENGINES, JANGGI_NET, XIANGQI_NET, siblings, type Release } from '../core/catalog.ts';
import { Manager } from '../core/manager.ts';
import { UciProcess } from '../host/node/process.ts';
import { FAIRY_ELO, strengthOf } from '../core/opponent.ts';
import { Registry } from '../core/registry.ts';
import { LICHESS } from '../shared/games/lichess.ts';
import { FAIRY } from '../shared/games/fairy.ts';
import { fake, logOf, make7z, posix, script, serve, sleep, tmp, until, writeExe, failure } from './support/util.ts';

const linux = (...flags: string[]) => ({ platform: 'linux', arch: 'x64', flags: new Set(flags) });
const sha = (b: Buffer) => 'sha256:' + createHash('sha256').update(b).digest('hex');
const release = (tag: string, base: string, files: Record<string, Buffer>, digest: (b: Buffer) => string | null = sha): Release =>
  ({ tag_name: tag, draft: false, prerelease: false, assets: Object.entries(files).map(([name, b]) => ({ name, size: b.length, digest: digest(b), browser_download_url: `${base}/${name}` })) });
const files = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
/** A release of Fairy-Stockfish as the app's fork publishes it: the engine and, beside it, the xiangqi net. */
const FSF_TAG = 'Fairy-Stockfish-2026-12-04', fsf = (...flags: string[]) => ({ ...files({ 'fairy-stockfish-largeboard_x86-64': script('Fairy-Stockfish 231226 LB', '--variants', ...flags) }), [XIANGQI_NET]: Buffer.from('a net'), [JANGGI_NET]: Buffer.from('a janggi net') });
const byPath = (f: Record<string, Buffer>) => Object.fromEntries(Object.entries(f).map(([k, v]) => ['/' + k, v]));
/** No test may reach the network: everything that is not local goes through here. */
const net = (t: { after(f: () => void): void }, reply: (url: string) => Response | Promise<Response>) => {
  const real = globalThis.fetch, calls: string[] = [];
  const m = mock.method(globalThis, 'fetch', (u: string | URL, i?: RequestInit) => String(u).startsWith('http://127.0.0.1') ? real(u, i) : (calls.push(String(u)), Promise.resolve(reply(String(u)))));
  t.after(() => m.mock.restore());
  return calls;
};

test('a build this CPU cannot run: it dies in the test and the next one is tried', { skip: !posix }, async () => {
  const f = files({ 'reckless-linux-avx2': '#!/bin/sh\nkill -ILL $$\n', 'reckless-linux-generic': script('Reckless 0.9.0') }), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux('avx2'), { reckless: [release('v0.9.0', s.url, f)] });
  await m.install('reckless');
  assert.deepEqual(m.state().tasks, []);
  assert.deepEqual(s.hits, ['/reckless-linux-avx2', '/reckless-linux-generic']);
  const e = reg.data.engines[0];
  assert.deepEqual([e.name, e.version, e.source], ['Reckless 0.9.0', '0.9.0', 'reckless']); assert.ok(reg.available(e) && reg.owns(e.path));
  assert.deepEqual(readdirSync(join(reg.dir, 'tmp')), [], 'temporaries cleaned up');
  s.close();
});
test('unsigned or tampered file: nothing is installed, and it can be retried', { skip: !posix }, async () => {
  const f = files({ 'reckless-linux-generic': script('Reckless 0.9.0') }), s = await serve(byPath(f));
  const tested = { reckless: [release('v0.9.0', s.url, f, () => null)] }, reg = new Registry(tmp()), m = new Manager(reg, linux(), tested);
  await m.install('reckless');
  assert.match(failure(m.state().tasks), /SHA-256 of this file/); assert.equal(s.hits.length, 0, 'not even downloaded');
  tested.reckless = [release('v0.9.0', s.url, f, () => 'sha256:' + '0'.repeat(64))];
  await m.install('reckless');
  assert.match(failure(m.state().tasks), /does not match/); assert.equal(reg.data.engines.length, 0);
  tested.reckless = [release('v0.9.0', s.url, f)];
  await m.install('reckless');
  assert.deepEqual(m.state().tasks, []); assert.equal(reg.data.engines.length, 1);
  s.close();
});
test('cancelling halfway leaves no traces; two clicks make a single download', { skip: !posix }, async () => {
  const f = files({ 'reckless-linux-generic': script('Reckless 0.9.0', '--slow', '400') }), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { reckless: [release('v0.9.0', s.url, f)] });
  const p = m.install('reckless'); await m.install('reckless');
  await until(() => (x => x?.state === 'running' && x.phase === 'TESTING')(m.state().tasks[0]), 'testing'); m.cancel('reckless'); await p;
  assert.equal(s.hits.length, 1); assert.deepEqual(m.state().tasks, []); assert.equal(reg.data.engines.length, 0);
  assert.deepEqual(readdirSync(join(reg.dir, 'tmp')), []);
  s.close();
});
test('removing deletes the files the app downloaded', { skip: !posix }, async () => {
  const f = files({ 'reckless-linux-generic': script('Reckless 0.9.0') }), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { reckless: [release('v0.9.0', s.url, f)] });
  await m.install('reckless'); const path = reg.abs(reg.data.engines[0].path);
  m.remove('reckless'); assert.equal(reg.data.engines.length, 0);
  await until(() => !existsSync(path), 'file deleted'); assert.ok(existsSync(join(reg.dir, 'engines.json')));
  s.close();
});
test('your own engine is never deleted from disk, even if it is inside the data folder', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux()); mkdirSync(join(reg.dir, 'mine'));
  const file = writeExe(join(reg.dir, 'mine', 'engine'), script('Mine 1'));
  await m.addCustom(file); assert.equal(reg.data.engines[0].name, 'Mine 1');
  m.remove(reg.data.engines[0].id); await sleep(1500); // the real deletion waits 1.2 s
  assert.ok(existsSync(file));
});
test('nets: without lc0 it says what is missing; Maia plays on instinct; removing Leela removes them', { skip: !posix }, async t => {
  const good = gzipSync(Buffer.concat([Buffer.from([0x0d, 0xc0, 1, 0, 0]), Buffer.alloc(100)]));
  const calls = net(t, u => new Response(u.includes('maia') ? good : '<html>error</html>'));
  const reg = new Registry(tmp()), m = new Manager(reg, linux()), log = join(reg.dir, 'log');
  await m.addNet('maia-1500'); assert.match(failure(m.state().tasks), /lc0/); assert.equal(calls.length, 0);
  await m.addCustom(writeExe(join(reg.dir, 'lc0'), script('Lc0 v0.32.1', '--weights', '--log', log)));
  await m.addNet('maia-1500'); await m.addNet('t1-256');
  assert.match(failure(m.state().tasks, 't1-256'), /net/);
  const e = reg.data.engines[0];
  assert.deepEqual([reg.data.engines.length, e.name, e.nodes, e.net], [1, 'Maia 1500', 1, 'maia-1500']);
  assert.ok(logOf(log).some(l => l.startsWith('setoption name WeightsFile value ')), 'tested with its net');
  const net1 = reg.abs(e.options!.WeightsFile); assert.ok(existsSync(net1));
  m.remove('lc0'); assert.equal(reg.data.engines.length, 0);
  await until(() => !existsSync(net1), 'net deleted'); assert.ok(existsSync(join(reg.dir, 'lc0')), 'your lc0 stays');
});
test('five nets asked for together on a system without Leela: Leela is downloaded only once', { skip: !posix }, async t => {
  const exe = Buffer.from(script('Lc0 v0.32.0', '--maia')), f = { 'lc0-v0.32.0-macos_12.6.1': exe }, s = await serve(byPath(f));
  net(t, () => new Response(gzipSync(Buffer.concat([Buffer.from([0x0d, 0xc0, 1, 0, 0]), Buffer.alloc(100)]))));
  const reg = new Registry(tmp()), m = new Manager(reg, { platform: 'darwin', arch: 'arm64', flags: null }, { lc0: [release('v0.32.0', s.url, f)] });
  await Promise.all([1100, 1300, 1500, 1700, 1900].map(e => m.addNet(`maia-${e}`)));
  assert.deepEqual(m.state().tasks, []); assert.equal(s.hits.length, 1); assert.equal(reg.data.engines.length, 5);
  assert.ok(reg.data.engines.every(e => reg.available(e)));
  s.close();
});
test('GitHub: asked once, then the disk cache counts; prereleases do not count', async t => {
  const calls = net(t, u => Response.json([{ ...release('x_99', '', { x: Buffer.from('1') }), prerelease: true }, u.includes('Stockfish') ? release('sf_20', 'http://x', { 'stockfish-linux-x86-64-universal.tar.gz': Buffer.from('1') }) : release('v0', '', {})]));
  const reg = new Registry(tmp()), m = new Manager(reg, linux('avx2', 'bmi2'));
  await m.refresh(); const n = calls.length;
  assert.ok(n > 0 && calls.every(u => u.startsWith('https://api.github.com/repos/')));
  await m.refresh();
  const again = new Manager(reg, linux('avx2', 'bmi2')); await again.refresh();
  assert.equal(calls.length, n, 'no extra request, not even when reopening the app');
  const b = again.state().engines.find(e => e.id === 'stockfish')!.builds[0];
  assert.deepEqual([b.version, b.newer], ['19', '20']);
});
test('GitHub unreachable or rate-limited: it is said, and the tested version stays installable', async t => {
  let mode = 0; net(t, () => { if (mode === 0) throw new TypeError('fetch failed'); return new Response('', { status: mode }); });
  const m = new Manager(new Registry(tmp()), linux());
  for (const [s, re] of [[0, /cannot be reached/], [403, /temporarily limited/], [429, /temporarily limited/], [500, /answered 500/]] as const) {
    mode = s; await m.refresh();
    assert.match(m.state().offline, re); assert.equal(m.state().checking, false);
    assert.equal(m.state().engines.find(e => e.id === 'stockfish')!.builds[0].version, '19');
  }
});
test('damaged version cache: start from scratch', () => {
  for (const text of ['{', 'null', '{"a":1}', '[1,2]']) {
    const reg = new Registry(tmp()); writeFileSync(join(reg.dir, 'releases.json'), text);
    assert.equal(new Manager(reg, linux()).state().engines.length, ENGINES.length, text);
  }
});
test('settings: limits respected, defaults not saved, unknown ones ignored, reset', async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux()); reg.put(fake('sf'));
  const set = (name: string, value: string | null) => m.configure({ t: 'mgr-config', id: 'sf', option: { name, value } }), e = () => reg.data.engines[0];
  set('UCI_Elo', '1500'); assert.equal(e().options, undefined, 'nothing is touched before the options are known');
  await m.loadOptions('sf');
  assert.deepEqual(m.state().entries[0].options!.map(o => o.name), ['UCI_LimitStrength', 'UCI_Elo', 'Style', 'SyzygyPath']);
  set('UCI_Elo', '9999'); set('Style', 'Risky'); set('Style2', 'x'); set('SyzygyPath', 'a\nquit'); set('UCI_LimitStrength', 'maybe');
  assert.deepEqual(e().options, { UCI_Elo: '3190', Style: 'Risky' });
  set('UCI_Elo', '1320'); set('Style', null); assert.deepEqual(e().options, {});
  m.configure({ t: 'mgr-config', id: 'sf', threads: 99999, hash: 1 }); assert.deepEqual([e().threads, e().hash], [availableParallelism(), 16]);
  m.configure({ t: 'mgr-config', id: 'sf', threads: null }); assert.equal(e().threads, undefined);
  m.configure({ t: 'mgr-config', id: 'ghost', threads: 2 });
  set('Style', 'Risky'); m.resetConfig('sf'); assert.deepEqual([e().hash, e().options], [undefined, undefined]);
  m.settings(0, 1e9); assert.deepEqual([reg.data.threads, reg.data.hash], [1, 65536]);
  m.settings(NaN, NaN); assert.deepEqual([reg.data.threads, reg.data.hash], [1, 256]);
  assert.deepEqual(JSON.parse(readFileSync(join(reg.dir, 'engines.json'), 'utf8')).hash, 256);
});
test('an engine that does not answer when its card is opened: an error in the card, not a hang', async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux());
  reg.put({ id: 'x', name: 'X', path: process.execPath, args: ['-e', 'process.exit(1)'] });
  await m.loadOptions('x'); await sleep(0);
  assert.match(m.state().entries[0].optionsError!, /exited with code 1/);
});
test('Pikafish from a 7z archive for every system: the right executable, the net next to it, and xiangqi as its game', { skip: !posix }, async () => {
  const z = await make7z({
    'Pikafish-Linux-x86-64-universal': script('Pikafish 2026-09-06', '--ranks0'),
    'Pikafish-MacOS-universal': '#!/bin/sh\nexit 1\n', 'Pikafish-Windows-x86-64-universal.exe': 'x', 'pikafish.nnue': 'net',
  });
  const f = { 'Pikafish.2026-09-06.7z': z }, s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { pikafish: [release('Pikafish-2026-09-06', s.url, f)] });
  assert.equal(m.state().engines.find(e => e.id === 'pikafish')!.game, 'xiangqi');
  await m.install('pikafish');
  assert.deepEqual(m.state().tasks, []);
  const e = reg.data.engines[0];
  assert.deepEqual([e.name, e.version, e.game, e.dialect], ['Pikafish 2026-09-06', '2026-09-06', 'xiangqi', { ranksFromZero: true }]);
  assert.match(e.path, /Pikafish-Linux-x86-64-universal$/);
  assert.equal(readFileSync(join(reg.abs(e.path), '..', 'pikafish.nnue'), 'utf8'), 'net');
  assert.equal(m.state().entries[0].game, 'xiangqi');
  s.close();
});
test('Fairy-Stockfish: without UCI_Variant it could not play xiangqi; the test sets it and checks the move', { skip: !posix }, async () => {
  const f = fsf(), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { fairy: [release(FSF_TAG, s.url, f)] });
  await m.install('fairy');
  assert.deepEqual(m.state().tasks, []);
  const e = reg.data.engines[0];
  assert.deepEqual([e.version, e.game, e.dialect], ['2026-12-04', 'xiangqi', { variant: 'xiangqi', evalFile: XIANGQI_NET }]);
  s.close();
});
test('Fairy-Stockfish\'s xiangqi net: beside the engine, checked, downloaded once; a release without it is not used', { skip: !posix }, async () => {
  const log = join(tmp(), 'log');
  const f = { ...fsf('--log', log), 'fairy-stockfish-largeboard_x86-64-bmi2': Buffer.from('#!/bin/sh\nkill -ILL $$\n') }, s = await serve(byPath(f));
  const cpu = linux('avx2', 'bmi2', 'popcnt', 'sse4_1');
  // Without the net the release is not suitable: nothing to install.
  const noNet = Object.fromEntries(Object.entries(f).filter(([k]) => k !== XIANGQI_NET && k !== JANGGI_NET));
  const tested = { fairy: [release(FSF_TAG, s.url, noNet)] }, reg = new Registry(tmp()), m = new Manager(reg, cpu, tested);
  assert.equal(m.state().engines.find(e => e.id === 'fairy')?.builds[0]?.version, undefined);
  await m.install('fairy');
  assert.match(failure(m.state().tasks), /no file suitable/); assert.equal(s.hits.length, 0);
  // A net that is not the published one: nothing installed.
  tested.fairy = [release(FSF_TAG, s.url, f, b => (b === f[XIANGQI_NET] ? 'sha256:' + '0'.repeat(64) : sha(b)))];
  await m.install('fairy');
  assert.match(failure(m.state().tasks), /does not match/); assert.equal(reg.data.engines.length, 0);
  // The first executable cannot run here: the second one is tried, with the net downloaded only once.
  tested.fairy = [release(FSF_TAG, s.url, f)]; s.hits.length = 0;
  await m.install('fairy');
  assert.deepEqual(m.state().tasks, []);
  assert.deepEqual(s.hits, ['/fairy-stockfish-largeboard_x86-64-bmi2', '/' + XIANGQI_NET, '/' + JANGGI_NET, '/fairy-stockfish-largeboard_x86-64']);
  const e = reg.data.engines.find(x => x.id === 'fairy')!;
  assert.ok(e.path.endsWith('fairy-stockfish-largeboard_x86-64'));
  assert.deepEqual(readFileSync(join(reg.abs(e.path), '..', XIANGQI_NET)), f[XIANGQI_NET], 'the net is beside the engine');
  assert.ok(logOf(log).includes('setoption name EvalFile value ' + XIANGQI_NET) && logOf(log).includes('net ' + XIANGQI_NET), 'and the engine uses it');
  assert.deepEqual(readdirSync(join(reg.dir, 'tmp')), [], 'temporaries cleaned up');
  // The size shown counts the net too.
  assert.equal(m.state().engines.find(x => x.id === 'fairy')?.builds[0]?.mb, (f['fairy-stockfish-largeboard_x86-64-bmi2'].length + f[XIANGQI_NET].length + f[JANGGI_NET].length) / 1e6);
  s.close();
});
test('Fairy-Stockfish without its net beside it: the engine stops, as the real one does', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), exe = writeExe(join(reg.dir, 'fsf'), script('Fairy-Stockfish 231226 LB', '--variants'));
  const p = new UciProcess(exe, [], { variant: 'xiangqi', evalFile: XIANGQI_NET });
  await p.init();
  await assert.rejects(p.ready());
  writeFileSync(join(reg.dir, XIANGQI_NET), 'a net');
  const q = new UciProcess(exe, [], { variant: 'xiangqi', evalFile: XIANGQI_NET });
  await q.init(); await q.ready(); q.kill();
});
test('xiangqi test: an engine answering with wrong ranks is not installed', { skip: !posix }, async () => {
  // It counts ranks from 1 while the app expects 0 for Pikafish: the move arrives shifted and is not legal.
  const z = await make7z({ 'Pikafish-Linux-x86-64-universal': script('Fake Pikafish') });
  const f = { 'Pikafish.2026-09-06.7z': z }, s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { pikafish: [release('Pikafish-2026-09-06', s.url, f)] });
  await m.install('pikafish');
  assert.match(failure(m.state().tasks), /valid move/); assert.equal(reg.data.engines.length, 0);
  s.close();
});
test('Pikafish added from disk: recognised by name, it becomes a xiangqi engine', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux());
  await m.addCustom(writeExe(join(reg.dir, 'pikafish'), script('Pikafish 2026-09-06', '--ranks0')));
  assert.deepEqual(m.state().tasks, []);
  assert.deepEqual([reg.data.engines[0].game, reg.data.engines[0].dialect], ['xiangqi', { ranksFromZero: true }]);
});
test('Fairy-Stockfish for xiangqi, shogi and the chess variants: a single file, downloaded once, installed for all', { skip: !posix }, async () => {
  const f = fsf(), s = await serve(byPath(f));
  const reg = new Registry(tmp()), m = new Manager(reg, linux(), { fairy: [release(FSF_TAG, s.url, f)] });
  // The tested shogi versions are those of the xiangqi entry.
  assert.equal(m.state().engines.find(e => e.id === 'fairy-shogi')!.builds[0].version, '2026-12-04');
  await m.install('fairy-shogi');
  assert.deepEqual(m.state().tasks, []);
  assert.deepEqual(s.hits, ['/fairy-stockfish-largeboard_x86-64', '/' + XIANGQI_NET, '/' + JANGGI_NET], 'downloaded once, with the nets');
  const [x, sh] = ['fairy', 'fairy-shogi'].map(id => reg.data.engines.find(e => e.id === id)!);
  assert.deepEqual([x.game, x.dialect, sh.game, sh.dialect], ['xiangqi', { variant: 'xiangqi', evalFile: XIANGQI_NET }, 'shogi', { variant: 'shogi' }]);
  assert.equal(x.path, sh.path);
  assert.deepEqual([strengthOf(x), strengthOf(sh)], [FAIRY_ELO, FAIRY_ELO], 'strength levels in both games');
  assert.deepEqual(m.state().engines.filter(e => e.id.startsWith('fairy')).map(e => e.installed?.vs), Array(2 + LICHESS.length + FAIRY.length).fill('tested'));
  assert.deepEqual(reg.data.engines.filter(e => e.id.startsWith('fairy-') && e.id !== 'fairy-shogi').map(e => [e.game, e.dialect?.variant, e.path === x.path]), [...LICHESS.map(v => [v, v, true]), ...FAIRY.map(v => [v.id, v.variant, true])]);
  // Removed for shogi, the file stays for the others; removed from all, it goes.
  m.remove('fairy-shogi'); await sleep(1500);
  assert.ok(reg.available(x)); assert.equal(reg.data.engines.length, 1 + LICHESS.length + FAIRY.length);
  // Reinstalled for shogi: no download, the xiangqi file is reused.
  await m.install('fairy-shogi');
  assert.equal(s.hits.length, 3); assert.equal(reg.data.engines.find(e => e.id === 'fairy-shogi')!.path, x.path);
  for (const e of [...reg.data.engines]) m.remove(e.id);
  await sleep(1500);
  assert.ok(!existsSync(reg.abs(x.path)));
});
test('Fairy-Stockfish installed twice (before sharing): at startup a single file remains', { skip: !posix }, () => {
  const reg = new Registry(tmp()), exe = (d: string) => writeExe(join(mkdirSync(join(reg.dir, 'engines', d), { recursive: true })!, 'fairy-stockfish'), script('Fairy-Stockfish 14.0.1 XQ', '--variants'));
  const a = exe('fairy-14.0.1-aaa'), b = exe('fairy-shogi-14.0.1-bbb');
  reg.put({ id: 'fairy', name: 'F', path: reg.rel(a), source: 'fairy', version: '14.0.1', build: 'auto', game: 'xiangqi', dialect: { variant: 'xiangqi' } });
  reg.put({ id: 'fairy-shogi', name: 'F', path: reg.rel(b), source: 'fairy-shogi', version: '14.0.1', build: 'auto', game: 'shogi', dialect: { variant: 'shogi' }, threads: 3 });
  const m = new Manager(reg, linux(), {});
  const sh = reg.data.engines.find(e => e.id === 'fairy-shogi')!;
  assert.equal(sh.path, reg.rel(a)); assert.equal(sh.threads, 3, 'the settings stay');
  return sleep(1500).then(() => { assert.ok(existsSync(a)); assert.ok(!existsSync(b)); m.removeAllListeners(); });
});
test('a file used by several entries is not deleted while one uses it: also when updating a single entry', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), a = writeExe(join(mkdirSync(join(reg.dir, 'engines', 'fairy-14.0.0-aaa'), { recursive: true })!, 'fairy-stockfish'), script('Fairy-Stockfish 14.0.0', '--variants'));
  reg.put({ id: 'fairy', name: 'F', path: reg.rel(a), source: 'fairy', version: '14.0.0', build: 'auto', game: 'xiangqi', dialect: { variant: 'xiangqi' } });
  reg.put({ id: 'fairy-shogi', name: 'F', path: reg.rel(a), source: 'fairy-shogi', version: '14.0.0', build: 'auto', game: 'shogi', dialect: { variant: 'shogi' } });
  const f = fsf(), s = await serve(byPath(f));
  const m = new Manager(reg, linux(), { fairy: [release(FSF_TAG, s.url, f)] });
  assert.equal(m.state().engines.find(e => e.id === 'fairy')?.installed?.vs, 'older', 'the old one is offered the update');
  await m.install('fairy');
  // The update applies to both games; only then does the old folder go.
  assert.deepEqual(reg.data.engines.map(e => e.version), Array(2 + LICHESS.length + FAIRY.length).fill('2026-12-04'), 'the chess variants too, which use the same file');
  const x = reg.data.engines.find(e => e.id === 'fairy')!;
  assert.deepEqual(x.dialect, { variant: 'xiangqi', evalFile: XIANGQI_NET }, 'xiangqi now gets the net');
  assert.ok(existsSync(join(reg.abs(x.path), '..', XIANGQI_NET)), 'the net is beside the engine');
  await sleep(1500);
  assert.ok(!existsSync(a));
  m.remove('fairy-shogi'); await sleep(1500);
  assert.ok(reg.available(reg.data.engines[0]));
});
test('Fairy-Stockfish already installed: new games using the same file show as installed at startup, without downloading; removed on purpose, it does not come back', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), a = writeExe(join(mkdirSync(join(reg.dir, 'engines', 'fairy-14.0.1-aaa'), { recursive: true })!, 'fairy-stockfish'), script('Fairy-Stockfish 14.0.1 XQ', '--variants'));
  // Like someone who had installed it for xiangqi and shogi before the chess variants existed.
  reg.put({ id: 'fairy', name: 'Fairy-Stockfish 14.0.1 XQ', path: reg.rel(a), source: 'fairy', version: '14.0.1', build: 'auto', game: 'xiangqi', dialect: { variant: 'xiangqi' } });
  reg.put({ id: 'fairy-shogi', name: 'Fairy-Stockfish 14.0.1 XQ', path: reg.rel(a), source: 'fairy-shogi', version: '14.0.1', build: 'auto', game: 'shogi', dialect: { variant: 'shogi' } });
  const m = new Manager(reg, linux(), {});
  // Every game that uses Fairy-Stockfish: Lichess variants, big chess and the others.
  for (const [id, game, variant] of [...LICHESS.map(v => [v, v, v]), ...FAIRY.map(v => [v.id, v.id, v.variant])]) {
    const e = reg.data.engines.find(x => x.id === `fairy-${id}`);
    assert.ok(e, id);
    assert.deepEqual([e.path, e.version, e.game, e.dialect, reg.available(e)], [reg.rel(a), '14.0.1', game, { variant }, true], id);
  }
  assert.equal(reg.data.engines.length, siblings(ENGINES.find(c => c.id === 'fairy')!).length, 'one entry per game, all on the same file');
  for (const e of m.state().engines.filter(x => x.id.startsWith('fairy'))) assert.equal(e.installed?.version, '14.0.1', `${e.id}: shows as installed, nothing to download`);
  assert.equal(m.state().engines.find(e => e.id === 'fairy-crazyhouse')!.installed?.version, '14.0.1');
  // Removed from atomic: on reopening the app it does not reappear, and the file stays for the others.
  m.remove('fairy-atomic'); await sleep(1500);
  assert.ok(existsSync(a));
  const again = new Manager(reg, linux(), {});
  assert.equal(reg.data.engines.some(e => e.id === 'fairy-atomic'), false);
  assert.equal(again.state().engines.find(e => e.id === 'fairy-atomic')!.installed, undefined);
  m.removeAllListeners(); again.removeAllListeners();
});
test('at startup our old Fairy-Stockfish updates by itself, shown as a startup job; Stockfish is not touched; a failure waits for the user', { skip: !posix }, async () => {
  const reg = new Registry(tmp()), a = writeExe(join(mkdirSync(join(reg.dir, 'engines', 'fairy-14.0.1-aaa'), { recursive: true })!, 'fairy-stockfish'), script('Fairy-Stockfish 14.0.1 XQ', '--variants'));
  const sfExe = writeExe(join(mkdirSync(join(reg.dir, 'engines', 'stockfish-18-a'), { recursive: true })!, 'stockfish'), script('Stockfish 18'));
  reg.put({ id: 'fairy', name: 'F', path: reg.rel(a), source: 'fairy', version: '14.0.1', build: 'auto', game: 'xiangqi', dialect: { variant: 'xiangqi' } });
  reg.put({ id: 'stockfish', name: 'Stockfish 18', path: reg.rel(sfExe), source: 'stockfish', stockfish: true, version: '18', build: 'auto' });
  const f = fsf(), s = await serve(byPath(f));
  const tested = { fairy: [release(FSF_TAG, s.url, f, b => (b === f[XIANGQI_NET] ? 'sha256:' + '0'.repeat(64) : sha(b)))], stockfish: [release('sf_19', s.url, {})] };
  // A net that does not match: the job fails and stays on the start screen until the user closes it.
  const m = new Manager(reg, linux(), tested), shown: string[] = [];
  m.on('state', () => shown.push(m.startupTasks().map(x => x.state).join()));
  await m.updateOurs();
  assert.ok(shown.includes('running'), 'shown while it runs');
  assert.match(failure(m.startupTasks()), /does not match/);
  m.cancel('fairy'); assert.deepEqual(m.startupTasks(), []);
  // Fixed: the next start updates it, and only it.
  tested.fairy = [release(FSF_TAG, s.url, f)];
  const again = new Manager(reg, linux(), tested);
  await again.updateOurs();
  assert.deepEqual(again.startupTasks(), []);
  assert.equal(reg.data.engines.find(e => e.id === 'fairy')?.version, '2026-12-04');
  assert.equal(reg.data.engines.find(e => e.id === 'stockfish')?.version, '18', 'not ours: left alone');
  // Up to date: nothing to do at the next start.
  const third = new Manager(reg, linux(), tested); let jobs = 0;
  third.on('state', () => { jobs += third.startupTasks().length; });
  await third.updateOurs(); assert.equal(jobs, 0);
  s.close();
});
