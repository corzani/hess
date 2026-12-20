import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Manager, entryOptions } from '../core/manager.ts';
import { Registry, type EngineEntry, type Entry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { TABLES, TB_SETS, tbUrl, type TbFile, type TbTables } from '../core/tablebase.ts';
import { TB_CP, fmtScore } from '../shared/score.ts';
import type { ServerMsg, Snapshot } from '../shared/types.ts';
import { insights, tbVerdict } from '../src/lib/insight.ts';
import { chess } from '../shared/games/chess.ts';
import { fake, logOf, serve, tmp, until, failure } from './support/util.ts';

const FIX = new URL('./fixtures/syzygy/', import.meta.url).pathname;
const body = (name: string) => readFileSync(join(FIX, name));
const row = (name: string, b = body(name)): TbFile => [name, b.length, createHash('sha256').update(b).digest('hex')];
// Little is needed to test: three "up to 5 pieces" files, two "6 pieces" ones (the same bytes, under another name).
const SIX = { 'KQvKP.rtbw': body('KQvK.rtbw'), 'KQvKP.rtbz': body('KQvK.rtbz') };
const tables = (): TbTables => ({ '345': ['KRvK.rtbw', 'KRvK.rtbz', 'KPvK.rtbw'].map(n => row(n)), '6': Object.entries(SIX).map(([n, b]) => row(n, b)) });
const site = (t: TbTables) => Object.fromEntries((['345', '6'] as const).flatMap(set => t[set].map(([n]) => [new URL(tbUrl('http://x/', set, n)).pathname, (SIX as Record<string, Buffer>)[n] ?? body(n)])));
const linux = { platform: 'linux', arch: 'x64', flags: new Set<string>() };
const setup = async (t = tables(), files = site(t)) => {
  const s = await serve(files), reg = new Registry(tmp());
  return { s, reg, m: new Manager(reg, linux, {}, { tables: t, base: s.url + '/' }), dir: join(reg.dir, 'tablebase') };
};

test('file list: 290 up to 5 pieces and 730 with 6, each with SHA-256, addresses in the right Lichess folders', () => {
  assert.deepEqual([TABLES['345'].length, TABLES['6'].length], [290, 730]);
  for (const [n, size, sha] of [...TABLES['345'], ...TABLES['6']]) { assert.match(n, /^K[QRBNP]*vK[QRBNP]*\.rtb[wz]$/); assert.ok(size > 0); assert.match(sha, /^[0-9a-f]{64}$/); }
  assert.ok(TABLES['345'].every(([n]) => n.length - 6 <= 5) && TABLES['6'].every(([n]) => n.length - 6 === 6));
  assert.equal(tbUrl('https://tablebase.lichess.ovh/tables/standard/', '345', 'KRvK.rtbw'), 'https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/KRvK.rtbw');
  assert.equal(tbUrl('https://tablebase.lichess.ovh/tables/standard/', '6', 'KQvKP.rtbz'), 'https://tablebase.lichess.ovh/tables/standard/6-dtz/KQvKP.rtbz');
  assert.deepEqual(TB_SETS.map(x => x.men), [5, 6]);
});

test('the 6-piece set brings the up-to-5 one along: every file in place, checked, and no temporaries', async () => {
  const { s, reg, m, dir } = await setup();
  assert.equal(m.state().tablebase.men, 0);
  await m.installTb('6');
  assert.deepEqual(m.state().tasks, []);
  assert.deepEqual(reg.data.tablebase, { sets: ['345', '6'] });
  assert.deepEqual(readdirSync(dir).sort(), ['KPvK.rtbw', 'KQvKP.rtbw', 'KQvKP.rtbz', 'KRvK.rtbw', 'KRvK.rtbz']);
  assert.deepEqual(readFileSync(join(dir, 'KRvK.rtbz')), body('KRvK.rtbz'));
  assert.deepEqual(s.hits, ['/3-4-5-wdl/KRvK.rtbw', '/3-4-5-dtz/KRvK.rtbz', '/3-4-5-wdl/KPvK.rtbw', '/6-wdl/KQvKP.rtbw', '/6-dtz/KQvKP.rtbz']);
  assert.deepEqual(readdirSync(join(reg.dir, 'tmp')), []);
  const st = m.state().tablebase;
  assert.equal(st.men, 6); assert.deepEqual(st.sets.map(x => [x.installed, x.files, x.partial]), [[true, 3, 0], [true, 2, 0]]);
  assert.deepEqual(JSON.parse(readFileSync(join(reg.dir, 'engines.json'), 'utf8')).tablebase, { sets: ['345', '6'] }, 'salvato');
  await m.installTb('345'); assert.equal(s.hits.length, 5, 'already installed: nothing to download');
});

test('interrupted download: it resumes from the missing file, without downloading the others again', async () => {
  const t = tables(), files = site(t), missing = files['/3-4-5-dtz/KRvK.rtbz'];
  delete files['/3-4-5-dtz/KRvK.rtbz'];
  const { s, reg, m, dir } = await setup(t, files);
  await m.installTb('345');
  assert.match(failure(m.state().tasks), /404/);
  assert.deepEqual(reg.data.tablebase, { sets: [], next: { set: '345', i: 1 } });
  assert.deepEqual(readdirSync(dir), ['KRvK.rtbw']);
  assert.equal(m.state().tablebase.men, 0); assert.equal(m.state().tablebase.sets[0].partial, 1);
  files['/3-4-5-dtz/KRvK.rtbz'] = missing; s.hits.length = 0;
  await m.installTb('345');
  assert.deepEqual(s.hits, ['/3-4-5-dtz/KRvK.rtbz', '/3-4-5-wdl/KPvK.rtbw']);
  assert.deepEqual(reg.data.tablebase, { sets: ['345'] });
  // Also after reopening the app.
  const again = new Registry(reg.dir); assert.deepEqual(again.data.tablebase, { sets: ['345'] });
});

test('a file different from the expected one does not get in, and the download can be cancelled', async () => {
  const t = tables(); t['345'][1] = ['KRvK.rtbz', t['345'][1][1], '0'.repeat(64)];
  const { m, reg, dir } = await setup(t);
  await m.installTb('345');
  assert.match(failure(m.state().tasks), /SHA-256/);
  assert.deepEqual(readdirSync(dir), ['KRvK.rtbw']); assert.deepEqual(reg.data.tablebase?.next, { set: '345', i: 1 });
  assert.deepEqual(readdirSync(join(reg.dir, 'tmp')), []);
  m.cancel('tablebase'); assert.deepEqual(m.state().tasks, []);
  const p = m.installTb('345'); m.cancel('tablebase'); await p;
  assert.deepEqual(m.state().tasks, []); assert.equal(m.state().tablebase.men, 0);
});

test('removing the 6-piece set leaves the others; removing the up-to-5 one removes everything', async () => {
  const { m, reg, dir } = await setup();
  await m.installTb('6');
  await m.removeTb('6');
  assert.deepEqual(reg.data.tablebase, { sets: ['345'] }); assert.deepEqual(readdirSync(dir).sort(), ['KPvK.rtbw', 'KRvK.rtbw', 'KRvK.rtbz']);
  await m.removeTb('345');
  assert.equal(reg.data.tablebase, undefined); assert.ok(!existsSync(dir));
});

test('only chess engines get them (not Maia, not the other games, not those that already have others), and the engines restart', async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux, {}, { tables: tables(), base: 'http://127.0.0.1:1/' });
  const sf: EngineEntry = { ...fake('sf'), slot: 1 }, dir = join(reg.dir, 'tablebase');
  assert.deepEqual(entryOptions(reg, sf), {});
  reg.update(d => ({ ...d, tablebase: { sets: ['345'] } }));
  assert.deepEqual(entryOptions(reg, sf), { SyzygyPath: dir, SyzygyPaths: dir });
  assert.deepEqual(entryOptions(reg, { ...sf, game: 'xiangqi' }), {});
  assert.deepEqual(entryOptions(reg, { ...sf, nodes: 1 }), {});
  assert.deepEqual(entryOptions(reg, { ...sf, options: { SyzygyPath: '/mie' } }), { SyzygyPath: '/mie' });
  reg.update(d => ({ ...d, tablebase: { sets: [], next: { set: '345', i: 2 } } }));
  assert.deepEqual(entryOptions(reg, sf), {}, 'half done they do not count');
  void m;
});

test('in analysis the engine gets the folder, and the app knows how far they reach', async () => {
  const t = await setup(), log = join(tmp(), 'log'), got: ServerMsg[] = [];
  t.reg.put(fake('sf', 'Stockfish 19', '--log', log));
  const ses = openSession(t.reg, t.m, x => got.push(x));
  const hello = () => got.filter((x): x is Extract<ServerMsg, { t: 'hello' }> => x.t === 'hello').at(-1)!;
  assert.equal(hello().tb, 0); const before = hello().engines[0].rev;
  await t.m.installTb('345');
  await until(() => hello().tb === 5, 'hello with the tablebases');
  assert.notEqual(hello().engines[0].rev, before, 'the engine restarts with the new option');
  ses.receive({ t: 'analyse', job: 1, fen: '8/8/8/4k3/8/8/8/4K2R w - - 0 1', moves: [], engines: ['sf'], multipv: 1, movetime: 200 });
  await until(() => got.some(x => x.t === 'status' && x.job === 1 && x.status === 'done'), 'analisi');
  assert.ok(logOf(log).includes(`setoption name SyzygyPath value ${t.dir}`), logOf(log).join('\n'));
  ses.close();
});

const snap = (score: Snapshot['lines'][number]['score'], tbhits = 3): Snapshot =>
  ({ lines: [{ mp: 1, depth: 20, seldepth: 20, score, pv: ['e1f2'], pvDepth: 20 }], history: [], nodes: 1, nps: 1, hashfull: 0, tbhits, time: 1 });
const SIDES = { white: 'WHITE', black: 'BLACK' };
test('the tablebase result: won, lost, drawn; nothing if they are missing, if there are more pieces or castling is possible', () => {
  const krk = '8/8/8/4k3/8/8/8/4K2R w - - 0 1';
  assert.deepEqual(tbVerdict(krk, snap({ cp: 20000 }), 5, SIDES), { tone: 'good', text: 'Tablebase: White wins.' });
  assert.deepEqual(tbVerdict(krk, snap({ cp: -19990 }), 5, SIDES)?.text, 'Tablebase: Black wins.');
  assert.deepEqual(tbVerdict(krk, snap({ mate: 12 }), 5, SIDES)?.text, 'Tablebase: White wins.');
  assert.deepEqual(tbVerdict(krk, snap({ cp: 0 }), 5, SIDES), { tone: 'plain', text: 'Tablebase: it is a draw.' });
  assert.equal(tbVerdict(krk, snap({ cp: -29 }), 5, SIDES), null, 'a win made uncertain by the 50-move rule');
  assert.equal(tbVerdict(krk, snap({ cp: 20000 }, 0), 5, SIDES), null, 'the engine did not use them');
  assert.equal(tbVerdict(krk, snap({ cp: 20000 }), 0, SIDES), null, 'not installed');
  assert.equal(tbVerdict('8/8/8/4k3/8/8/2PPP3/4K2R w - - 0 1', snap({ cp: 20000 }), 5, SIDES), null, 'six pieces');
  assert.equal(tbVerdict('8/8/8/4k3/8/8/8/4K2R w K - 0 1', snap({ cp: 20000 }), 5, SIDES), null, 'arrocco possibile');
  assert.equal(tbVerdict(krk, undefined, 5, SIDES), null);
  assert.deepEqual([fmtScore({ cp: 20000 }), fmtScore({ cp: -TB_CP }), fmtScore({ cp: 18999 })], ['+TB', '−TB', '+190']);
});

const bin = new URL('../engines/stockfish-19', import.meta.url).pathname;
test('with the real Stockfish and three small tablebases: exact win and draw', { skip: !existsSync(bin), timeout: 30000 }, async () => {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  cpSync(FIX, join(reg.dir, 'tablebase'), { recursive: true }); reg.update(d => ({ ...d, tablebase: { sets: ['345'] } }));
  reg.put({ id: 'stockfish', name: 'Stockfish 19', path: bin, stockfish: true });
  reg.update(d => ({ ...d, threads: 1 }));
  const ses = openSession(reg, new Manager(reg, linux, {}, { tables: tables(), base: 'http://127.0.0.1:1/' }), x => got.push(x));
  const run = async (job: number, fen: string) => {
    ses.receive({ t: 'analyse', job, fen, moves: [], engines: ['stockfish'], multipv: 1, movetime: 300 });
    await until(() => got.some(x => x.t === 'status' && x.job === job && x.status === 'done'), 'analisi', 15000);
    return got.filter((x): x is Extract<ServerMsg, { t: 'snap' }> => x.t === 'snap' && x.job === job).at(-1)!.snap;
  };
  const win = await run(1, '8/8/8/4k3/8/8/8/4K2R w - - 0 1');
  assert.equal(tbVerdict('8/8/8/4k3/8/8/8/4K2R w - - 0 1', win, 5, SIDES)?.text, 'Tablebase: White wins.');
  // King and pawn against king, with the black king in front of the pawn: a draw.
  const draw = await run(2, '8/8/8/8/8/4k3/4P3/4K3 w - - 0 1');
  assert.equal(tbVerdict('8/8/8/8/8/4k3/4P3/4K3 w - - 0 1', draw, 5, SIDES)?.text, 'Tablebase: it is a draw.');
  ses.close();
});

test('with the tablebase result, moves of the same value changing places is not called indecision', () => {
  const krk = '8/8/8/4k3/8/8/8/4K2R w - - 0 1', moves = ['e1f2', 'h1h5', 'e1d2', 'h1h4', 'e1f2'];
  const s: Snapshot = { ...snap({ cp: 20000 }), time: 1000, history: moves.map((move, i) => ({ t: 400 + i * 100, depth: 20 + i, score: { cp: 20000 }, move })) };
  const undecided = (decided: boolean) => insights(chess, krk, s, [], undefined, decided).some(i => i.text.startsWith('Undecided'));
  assert.equal(undecided(false), true, 'without tablebases the warning stays');
  assert.equal(undecided(true), false);
});
