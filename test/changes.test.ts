import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINES, JANGGI_NET, parseReleases, siblings } from '../core/catalog.ts';
import { adopted, configured, homeOf, removed, reset, reusable, shared, stale, tbFileDone, tbRemoved, tbSetDone, undeclined, unusedHome, withSettings } from '../core/changes.ts';
import { freeSlot, parseData, withEntry, type Data, type Disk, type Entry } from '../core/registry.ts';
import type { OptionDef } from '../shared/types.ts';
import { dialectOptions } from '../shared/games/dialect.ts';

const DIR = '/data';
const disk = (missing: string[] = [], nets: string[] = []): Disk => ({ dir: DIR, available: e => !missing.includes(e.path), beside: (_, n) => nets.includes(n) });
const base = (engines: Entry[], more: Partial<Data> = {}): Data => ({ threads: 4, hash: 256, engines, ...more });
/** Frozen all the way down: a pure function that writes into its input throws. */
function frozen<T>(x: T): T {
  if (typeof x === 'object' && x !== null) { Object.values(x).forEach(frozen); Object.freeze(x); }
  return x;
}
const cat = (id: string) => ENGINES.find(e => e.id === id)!;
const FS = 'engines/fairy-14.0.1-abc/fairy-stockfish';
const fairy: Entry = { id: 'fairy', name: 'Fairy-Stockfish 14', path: FS, slot: 2, source: 'fairy', version: '14.0.1', build: 'main', game: 'xiangqi', dialect: { variant: 'xiangqi' } };
const maia: Entry = { id: 'net-maia-1500', name: 'maia', path: 'engines/lc0-0.32-x/lc0', slot: 3, source: 'lc0', net: 'maia-1500', options: { WeightsFile: 'nets/maia-1500.pb.gz' }, nodes: 1 };

test('colours: the least used of the eight; a replaced entry keeps its own', () => {
  assert.equal(freeSlot([]), 1);
  assert.equal(freeSlot([{ ...fairy, slot: 1 }, { ...maia, slot: 2 }]), 3);
  const d = frozen(base([fairy]));
  const again = withEntry(d, { ...fairy, name: 'new name' });
  assert.equal(again.engines.length, 1); assert.equal(again.engines[0]?.slot, 2); assert.equal(again.engines[0]?.name, 'new name');
  assert.equal(withEntry(d, { id: 'x', name: 'x', path: '/x' }).engines[1]?.slot, 1);
});

test('an update keeps the user settings and offers the old file for deletion; lc0 moves its nets along', () => {
  const sf: Entry = { id: 'stockfish', name: 'Stockfish 18', path: 'engines/sf-18-a/sf', slot: 1, source: 'stockfish', version: '18', threads: 2, hash: 64, options: { Contempt: '10' } };
  const ch = adopted(frozen(base([sf])), cat('stockfish'), 'engines/sf-19-b/sf', 'Stockfish 19', '19', 'main');
  assert.deepEqual(ch.trash, ['engines/sf-18-a/sf']);
  assert.deepEqual(ch.data.engines[0], { id: 'stockfish', name: 'Stockfish 19', path: 'engines/sf-19-b/sf', source: 'stockfish', stockfish: true, version: '19', build: 'main', threads: 2, hash: 64, options: { Contempt: '10' }, slot: 1 });
  const lc0 = adopted(frozen(base([maia], { lc0: { path: maia.path } })), cat('lc0'), 'engines/lc0-0.33-y/lc0', 'Lc0', '0.33', undefined);
  assert.deepEqual(lc0.data.lc0, { path: 'engines/lc0-0.33-y/lc0', version: '0.33' });
  assert.equal(lc0.data.engines[0]?.path, 'engines/lc0-0.33-y/lc0');
  assert.deepEqual(lc0.trash, [maia.path]);
});

test('the same program installed for another game is reused only in the same version and build, and only if the app installed it', () => {
  const d = frozen(base([fairy]));
  assert.equal(reusable(d, disk(), cat('fairy-shogi'), '14.0.1', 'main'), fairy);
  assert.equal(reusable(d, disk(), cat('fairy-shogi'), '14.0.2', 'main'), undefined);
  assert.equal(reusable(d, disk([FS]), cat('fairy-shogi'), '14.0.1', 'main'), undefined, 'file gone');
  assert.equal(reusable(base([{ ...fairy, path: '/home/me/fs' }]), disk(), cat('fairy-shogi'), '14.0.1', 'main'), undefined, 'not ours');
});

test('at startup: the other games of an installed program appear, except those declined; two copies become one', () => {
  const ch = shared(frozen(base([fairy], { declined: ['fairy-shogi'] })), disk());
  const ids = ch.data.engines.map(e => e.id);
  const others = siblings(cat('fairy')).map(c => c.id).filter(id => id !== 'fairy' && id !== 'fairy-shogi');
  assert.ok(others.length > 5 && others.every(id => ids.includes(id)));
  assert.ok(!ids.includes('fairy-shogi'));
  assert.ok(ch.data.engines.every(e => e.path === FS));
  assert.equal(ch.data.engines.find(e => e.id === 'fairy-crazyhouse')?.game, 'crazyhouse');
  assert.deepEqual(ch.trash, []);
  const copy: Entry = { ...fairy, id: 'fairy-shogi', path: 'engines/fairy-14.0.1-zzz/fairy-stockfish', slot: 4, game: 'shogi', dialect: { variant: 'shogi' } };
  const two = shared(frozen(base([fairy, copy])), disk());
  assert.equal(two.data.engines.find(e => e.id === 'fairy-shogi')?.path, FS);
  assert.deepEqual(two.trash, [copy.path]);
  assert.deepEqual(shared(base([fairy, { ...copy, version: '14.0.0' }]), disk()).trash, [], 'different versions stay apart');
});

test('removing: Leela takes its nets along; a shared program is remembered as declined; a net by its own id', () => {
  const d = frozen(base([fairy, maia], { lc0: { path: maia.path } }));
  const lc0 = removed(d, 'lc0');
  assert.deepEqual(lc0?.data, base([fairy]));
  assert.deepEqual(lc0?.trash, [maia.path, 'nets/maia-1500.pb.gz']);
  const f = removed(d, 'fairy');
  assert.deepEqual(f?.data.declined, ['fairy']); assert.deepEqual(f?.trash, [FS]);
  assert.deepEqual(undeclined(f!.data, 'fairy').declined, []);
  const net = removed(d, 'maia-1500');
  assert.deepEqual(net?.data.engines, [fairy]); assert.deepEqual(net?.trash, ['nets/maia-1500.pb.gz']); assert.equal(net?.data.declined, undefined);
  assert.equal(removed(d, 'nobody'), null);
});

test('a folder of the app is deleted only when no entry uses it any more; files elsewhere never', () => {
  assert.equal(homeOf(DIR, FS), 'engines/fairy-14.0.1-abc');
  assert.equal(homeOf(DIR, '/home/me/sf'), null);
  assert.equal(homeOf(DIR, 'engines'), null);
  const d = frozen(base([fairy, maia], { lc0: { path: maia.path } }));
  assert.equal(unusedHome(d, DIR, FS), null);
  assert.equal(unusedHome(base([maia]), DIR, FS), 'engines/fairy-14.0.1-abc');
  assert.equal(unusedHome(d, DIR, 'nets/maia-1500.pb.gz'), null, 'weights in use');
  assert.equal(unusedHome(base([fairy]), DIR, 'nets/maia-1500.pb.gz'), 'nets/maia-1500.pb.gz');
});

test('settings: limits, automatic again with null, unknown options change nothing, reset keeps only the weights', () => {
  const hashDef: OptionDef = { name: 'Skill Level', type: 'spin', def: '20', min: 0, max: 20 };
  const d = frozen(base([fairy, maia]));
  const one = (x: Data | null, id = 'fairy') => x?.engines.find(e => e.id === id);
  assert.equal(one(configured(d, { t: 'mgr-config', id: 'fairy', threads: 99 }, undefined, 8))?.threads, 8);
  assert.equal(one(configured(d, { t: 'mgr-config', id: 'fairy', hash: 3 }, undefined, 8))?.hash, 16);
  assert.ok(!('threads' in one(configured(base([{ ...fairy, threads: 3 }]), { t: 'mgr-config', id: 'fairy', threads: null }, undefined, 8))!));
  assert.equal(configured(d, { t: 'mgr-config', id: 'fairy', option: { name: 'Nope', value: '1' } }, undefined, 8), null);
  assert.equal(configured(d, { t: 'mgr-config', id: 'nobody', threads: 1 }, undefined, 8), null);
  assert.deepEqual(one(configured(d, { t: 'mgr-config', id: 'fairy', option: { name: 'Skill Level', value: '5' } }, hashDef, 8))?.options, { 'Skill Level': '5' });
  assert.deepEqual(one(configured(base([{ ...fairy, options: { 'Skill Level': '5' } }]), { t: 'mgr-config', id: 'fairy', option: { name: 'Skill Level', value: '20' } }, hashDef, 8))?.options, {}, 'the default is not saved');
  assert.deepEqual(one(reset(base([{ ...maia, threads: 1, options: { WeightsFile: 'nets/x', Foo: '1' } }]), maia.id), maia.id), { ...maia, options: { WeightsFile: 'nets/x' } });
  assert.deepEqual(one(reset(base([{ ...fairy, hash: 32, options: { A: '1' } }]), 'fairy')), fairy);
  assert.deepEqual(withSettings(d, 0, 1e9, 8), { ...d, threads: 1, hash: 65536 });
  assert.deepEqual(withSettings(d, 5.7, Number.NaN, 8), { ...d, threads: 5, hash: 256 });
});

test('tablebases: progress resumes, a finished set is in order, removing 5 pieces takes the 6 along', () => {
  const d = frozen(base([]));
  const half = tbFileDone(d, '345', 3);
  assert.deepEqual(half.tablebase, { sets: [], next: { set: '345', i: 3 } });
  const done = tbSetDone(tbSetDone(half, '6'), '345');
  assert.deepEqual(done.tablebase, { sets: ['345', '6'] });
  assert.deepEqual(tbRemoved(frozen(done), '6'), { data: base([], { tablebase: { sets: ['345'] } }), gone: ['6'] });
  assert.deepEqual(tbRemoved(frozen(done), '345'), { data: base([]), gone: ['345', '6'] });
  assert.deepEqual(tbRemoved(frozen(tbFileDone(tbSetDone(d, '345'), '6', 2)), '6').data.tablebase, { sets: ['345'] }, 'a half download of 6 goes too');
});

test('engines.json read back: the right shape is taken, anything else refused whole', () => {
  const defaults = base([]);
  const good = parseData(JSON.stringify({ threads: 2, engines: [fairy, maia] }), defaults);
  assert.ok(good.ok); assert.equal(good.value.hash, 256); assert.equal(good.value.engines.length, 2);
  for (const bad of ['{', '[]', '{"engines": {}}', '{"engines": [{"id": 1, "path": "x"}]}', '{"threads": 0, "engines": []}',
    JSON.stringify({ engines: [{ ...maia, options: {} }] }), JSON.stringify({ engines: [{ ...fairy, args: [1] }] }), '{"engines": [], "declined": "x"}'])
    assert.equal(parseData(bad, defaults).ok, false, bad);
});
test('engines.json read back: the net beside an engine is a bare file name, never a path', () => {
  const defaults = base([]), withDialect = (dialect: unknown) => JSON.stringify({ engines: [{ ...fairy, dialect }] });
  for (const d of [{ variant: 'xiangqi', evalFile: 'xiangqi-83f16c17fe26.nnue' }, { variant: 'shogi' }, { ranksFromZero: true }, { usi: true }, { hub: true }])
    assert.ok(parseData(withDialect(d), defaults).ok, JSON.stringify(d));
  for (const d of [{ evalFile: '/etc/passwd' }, { evalFile: '../x.nnue' }, { evalFile: 'a\\b.nnue' }, { evalFile: '..' }, { evalFile: 3 }, { variant: 1 }, { usi: 'yes' }, 'xiangqi', []])
    assert.equal(parseData(withDialect(d), defaults).ok, false, JSON.stringify(d));
});
test('dialect: UCI_Variant first, then the net', () => {
  assert.deepEqual(dialectOptions({ variant: 'xiangqi', evalFile: 'xiangqi-83f16c17fe26.nnue' }), [['UCI_Variant', 'xiangqi'], ['EvalFile', 'xiangqi-83f16c17fe26.nnue']]);
  assert.deepEqual(dialectOptions({ variant: 'shogi' }), [['UCI_Variant', 'shogi']]);
  assert.deepEqual([dialectOptions(undefined), dialectOptions({ usi: true })], [[], []]);
});

test('GitHub releases: only published ones, only the fields used, odd entries left out', () => {
  const asset = { name: 'sf.tar', size: 10, digest: 'sha256:00', browser_download_url: 'https://x/sf.tar', uploader: { login: 'x' } };
  const list = parseReleases([
    { tag_name: 'sf_19', draft: false, prerelease: false, assets: [asset, { name: 'odd' }], body: 'notes' },
    { tag_name: 'sf_20-rc', draft: false, prerelease: true, assets: [asset] },
    { tag_name: 'draft', draft: true, prerelease: false, assets: [] },
    { tag_name: 5, assets: [] }, null, 'x',
  ]);
  assert.deepEqual(list, [{ tag_name: 'sf_19', draft: false, prerelease: false, assets: [{ name: 'sf.tar', size: 10, digest: 'sha256:00', browser_download_url: 'https://x/sf.tar' }] }]);
  assert.deepEqual(parseReleases({ message: 'Not Found' }), []);
  assert.equal(parseReleases([{ tag_name: 'a', assets: [{ ...asset, digest: null }] }])[0]?.assets[0]?.digest, null);
});

test('a game added at startup on a file already installed gets its net only if the net is already beside the file', () => {
  const base: Data = { threads: 1, hash: 16, engines: [fairy] };
  const jg = (nets: string[]) => shared(base, disk([], nets)).data.engines.find(e => e.id === 'fairy-janggi')?.dialect;
  assert.deepEqual(jg([]), { variant: 'janggi' }, 'an older install without the janggi net: the engine still starts');
  assert.deepEqual(jg([JANGGI_NET]), { variant: 'janggi', evalFile: JANGGI_NET });
});

test('stale: our Fairy-Stockfish older than the tested one is updated at startup, once per file; the others are left alone', () => {
  const owned = (e: Entry) => e.path.startsWith('engines/');
  const tested = (c: { id: string }) => (c.id.startsWith('fairy') ? '2026-12-04' : '19');
  const shogi: Entry = { ...fairy, id: 'fairy-shogi', slot: 3, game: 'shogi', dialect: { variant: 'shogi' } };
  const sf: Entry = { id: 'stockfish', name: 'Stockfish 18', path: 'engines/sf-18-a/sf', slot: 1, source: 'stockfish', version: '18' };
  // Stockfish is not ours: it stays at 18 until the user updates it.
  assert.deepEqual(stale(frozen(base([sf, fairy, shogi])), owned, tested), [{ id: 'fairy', build: 'main' }]);
  // Only the shogi entry left: it updates the file for all.
  assert.deepEqual(stale(frozen(base([shogi])), owned, tested), [{ id: 'fairy-shogi', build: 'main' }]);
  // Already tested, a newer one tried by the user, a file from disk, a missing file, an unknown tested version: nothing.
  assert.deepEqual(stale(base([{ ...fairy, version: '2026-12-04' }]), owned, tested), []);
  assert.deepEqual(stale(base([{ ...fairy, version: '2027-01-10' }]), owned, tested), []);
  assert.deepEqual(stale(base([{ ...fairy, path: '/opt/fsf' }]), owned, tested), []);
  assert.deepEqual(stale(base([fairy]), () => false, tested), []);
  assert.deepEqual(stale(base([fairy]), owned, () => undefined), []);
});
