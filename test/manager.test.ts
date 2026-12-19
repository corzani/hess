import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { ENGINES, cleanVersion, pickAssets, type CpuTarget, type Release } from '../core/catalog.ts';
import { checkNet, download } from '../host/node/download.ts';
import { Registry } from '../core/registry.ts';
import { Manager } from '../core/manager.ts';
import { tmp, failure } from './support/util.ts';

const rel = (tag: string, names: string[], prerelease = false): Release =>
  ({ tag_name: tag, prerelease, draft: false, assets: names.map(name => ({ name, size: 1, digest: null, browser_download_url: '' })) });
const cpu = (platform: string, arch: string, flags: string[] | null): CpuTarget => ({ platform, arch, flags: flags && new Set(flags) });
const eng = (id: string) => ENGINES.find(e => e.id === id)!;

test('builds: only those the CPU supports, the fastest first', () => {
  const r = [rel('b-v8.0.0', ['avx2', 'avx512', 'avx512vbmi2', 'bmi2', 'generic', 'ssse3'].map(x => `PlentyChess-8.0.0-linux-${x}`))];
  const names = (f: string[]) => pickAssets(eng('plentychess').builds[0], r, cpu('linux', 'x64', f))!.assets.map(a => a.name.split('-').at(-1));
  assert.deepEqual(names(['avx2', 'bmi2', 'ssse3']), ['bmi2', 'avx2', 'ssse3', 'generic']);
  assert.deepEqual(names([]), ['generic']);
  assert.equal(cleanVersion('b-v8.0.0'), '8.0.0');
  assert.equal(cleanVersion('sf_19'), '19');
  assert.equal(cleanVersion('Pikafish-2026-09-06'), '2026-09-06');
  assert.equal(cleanVersion('fairy_sf_14_0_1_xq'), '14.0.1');
  assert.equal(cleanVersion('lc0-v0.32.1'), '0.32.1');
});
test('lc0: no prereleases, and it goes down to the release that has the file for that system', () => {
  const r = [rel('v0.33.0-rc0', ['lc0-v0.33.0-rc0-macos_13.2.1'], true), rel('v0.32.1', ['lc0-v0.32.1-windows-cpu-dnnl.zip']), rel('v0.32.0', ['lc0-v0.32.0-macos_12.6.1'])];
  assert.equal(pickAssets(eng('lc0').builds[0], r, cpu('darwin', 'arm64', null))!.tag, 'v0.32.0');
  assert.equal(pickAssets(eng('lc0').builds[0], r, cpu('win32', 'x64', null))!.tag, 'v0.32.1');
  assert.equal(pickAssets(eng('lc0').builds[0], r, cpu('linux', 'x64', null)), null);
});
test('a download with the wrong signature is refused', async () => {
  const body = Buffer.from('ciao'), srv = createServer((_q, s) => s.end(body)).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`, o = { signal: new AbortController().signal, progress() {} };
  await download(url, join(tmp(), 'a'), { ...o, sha256: createHash('sha256').update(body).digest('hex') });
  await assert.rejects(download(url, join(tmp(), 'a'), { ...o, sha256: '0'.repeat(64) }), /SHA-256/);
  srv.close();
});
test('nets: recognised, and broken or fake ones not', async () => {
  const f = join(tmp(), 'n'), good = gzipSync(Buffer.concat([Buffer.from([0x0d, 0xc0, 1, 0, 0]), Buffer.alloc(5000, 7)]));
  writeFileSync(f, good); await checkNet(f);
  writeFileSync(f, good.subarray(0, good.length - 12)); await assert.rejects(checkNet(f), /damaged/);
  writeFileSync(f, gzipSync('<html>')); await assert.rejects(checkNet(f), /not a Leela net/);
});
test('engine from disk: an lc0 enables the nets, any other program is refused', { skip: process.platform === 'win32' }, async () => {
  const dir = tmp(), reg = new Registry(join(dir, 'd')), m = new Manager(reg, cpu('linux', 'x64', null));
  const fake = join(dir, 'lc0');
  writeFileSync(fake, '#!/bin/sh\nwhile read l; do case "$l" in uci) echo "id name Lc0 v0.32.1"; echo "option name WeightsFile type string default x"; echo uciok;; quit) exit;; esac; done\n'); chmodSync(fake, 0o755);
  await m.addCustom(fake);
  assert.equal(reg.data.lc0?.path, fake);
  assert.equal(reg.data.lc0?.version, '0.32.1');
  await m.addCustom('/bin/true');
  assert.match(failure(m.state().tasks), /does not look like a UCI/);
  m.remove('lc0');
  assert.equal(reg.data.lc0, undefined);
  assert.ok(existsSync(fake), 'the user\'s files are not touched');
  assert.equal(new Registry(join(dir, 'd')).data.engines.length, 0);
});
test('new untested version: it is tried, only «Piece values» is lost, and going back keeps the settings', { skip: process.platform === 'win32', timeout: 30000 }, async () => {
  const { execFileSync } = await import('node:child_process');
  const { readFileSync, mkdirSync } = await import('node:fs');
  const dir = tmp(), name = 'stockfish-linux-x86-64-universal.tar.gz';
  const make = (v: string, evalLine: string) => {
    const d = join(dir, v, 'stockfish'); mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'stockfish-linux'), `#!/bin/sh\nwhile read l; do case "$l" in uci) echo "id name Stockfish ${v}"; echo "option name UCI_Elo type spin default 1320 min 1320 max 3190"; echo uciok;; isready) echo readyok;; go*) echo "bestmove e2e4";; eval) echo "${evalLine}";; quit) exit;; esac; done\n`);
    chmodSync(join(d, 'stockfish-linux'), 0o755);
    execFileSync('tar', ['czf', join(dir, v + '.tgz'), '-C', join(dir, v), 'stockfish']);
    return readFileSync(join(dir, v + '.tgz'));
  };
  const files: Record<string, Buffer> = { '/19': make('19', 'Final evaluation      +0.15 (white side) [with scaled NNUE, ...]'), '/20': make('20', 'Final evaluation = 12 units') };
  const srv = createServer((q, s) => s.end(files[q.url!])).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const release = (v: string): Release => ({ tag_name: 'sf_' + v, draft: false, prerelease: false, assets: [{ name, size: files['/' + v].length, digest: 'sha256:' + createHash('sha256').update(files['/' + v]).digest('hex'), browser_download_url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/${v}` }] });
  const data = join(dir, 'd'); mkdirSync(data);
  writeFileSync(join(data, 'releases.json'), JSON.stringify([['official-stockfish/Stockfish', { at: Date.now(), list: [release('20'), release('19')] }]]));
  const reg = new Registry(data), m = new Manager(reg, cpu('linux', 'x64', []), { stockfish: [release('19')] });
  const sf = () => m.state().engines.find(e => e.id === 'stockfish')!;
  assert.deepEqual([sf().builds[0].version, sf().builds[0].newer], ['19', '20']);

  await m.install('stockfish');
  assert.deepEqual(m.state().tasks, []);
  assert.equal(sf().installed!.vs, 'tested'); assert.equal(sf().installed!.noEval, false);
  await m.loadOptions('stockfish');
  m.configure({ t: 'mgr-config', id: 'stockfish', threads: 2, option: { name: 'UCI_Elo', value: '1500' } });

  await m.install('stockfish', undefined, true);
  assert.deepEqual([sf().installed!.version, sf().installed!.vs, sf().installed!.noEval], ['20', 'newer', true]);
  await m.install('stockfish');
  assert.deepEqual([sf().installed!.version, sf().installed!.vs, sf().installed!.noEval], ['19', 'tested', false]);
  assert.deepEqual([reg.data.engines[0].threads, reg.data.engines[0].options], [2, { UCI_Elo: '1500' }]);
  srv.close();
});
test('every engine has a tested, signed version for every system in the catalogue', async () => {
  const t = (await import('../core/tested.json', { with: { type: 'json' } })).default as Record<string, Release[]>;
  for (const c of ENGINES) for (const b of c.builds) for (const k of Object.keys(b.assets)) {
    const [platform, arch] = k.split('-'), p = pickAssets(b, t[c.same ?? c.id], cpu(platform, arch, null));
    assert.ok(p, `${c.id} ${k}`);
    for (const a of p.assets) { assert.match(a.digest!, /^sha256:[0-9a-f]{64}$/); assert.ok(a.browser_download_url.startsWith(`https://github.com/${c.repo}/`)); }
  }
});
