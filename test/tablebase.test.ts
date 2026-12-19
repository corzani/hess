import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Manager, entryOptions } from '../core/manager.ts';
import { Registry, type Entry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { TABLES, TB_SETS, tbUrl, type TbFile, type TbTables } from '../core/tablebase.ts';
import { TB_CP, fmtScore } from '../shared/score.ts';
import type { ServerMsg, Snapshot } from '../shared/types.ts';
import { tbVerdict } from '../src/lib/insight.ts';
import { fake, logOf, serve, tmp, until } from './support/util.ts';

const FIX = new URL('./fixtures/syzygy/', import.meta.url).pathname;
const body = (name: string) => readFileSync(join(FIX, name));
const row = (name: string, b = body(name)): TbFile => [name, b.length, createHash('sha256').update(b).digest('hex')];
// Per provare basta poco: tre file "fino a 5 pezzi", due "da 6" (gli stessi byte, con un altro nome).
const SIX = { 'KQvKP.rtbw': body('KQvK.rtbw'), 'KQvKP.rtbz': body('KQvK.rtbz') };
const tables = (): TbTables => ({ '345': ['KRvK.rtbw', 'KRvK.rtbz', 'KPvK.rtbw'].map(n => row(n)), '6': Object.entries(SIX).map(([n, b]) => row(n, b)) });
const site = (t: TbTables) => Object.fromEntries((['345', '6'] as const).flatMap(set => t[set].map(([n]) => [new URL(tbUrl('http://x/', set, n)).pathname, (SIX as Record<string, Buffer>)[n] ?? body(n)])));
const linux = { platform: 'linux', arch: 'x64', flags: new Set<string>() };
const setup = async (t = tables(), files = site(t)) => {
  const s = await serve(files), reg = new Registry(tmp());
  return { s, reg, m: new Manager(reg, linux, {}, { tables: t, base: s.url + '/' }), dir: join(reg.dir, 'tablebase') };
};

test('elenco dei file: 290 fino a 5 pezzi e 730 da 6, ognuno con SHA-256, indirizzi nelle cartelle giuste di Lichess', () => {
  assert.deepEqual([TABLES['345'].length, TABLES['6'].length], [290, 730]);
  for (const [n, size, sha] of [...TABLES['345'], ...TABLES['6']]) { assert.match(n, /^K[QRBNP]*vK[QRBNP]*\.rtb[wz]$/); assert.ok(size > 0); assert.match(sha, /^[0-9a-f]{64}$/); }
  assert.ok(TABLES['345'].every(([n]) => n.length - 6 <= 5) && TABLES['6'].every(([n]) => n.length - 6 === 6));
  assert.equal(tbUrl('https://tablebase.lichess.ovh/tables/standard/', '345', 'KRvK.rtbw'), 'https://tablebase.lichess.ovh/tables/standard/3-4-5-wdl/KRvK.rtbw');
  assert.equal(tbUrl('https://tablebase.lichess.ovh/tables/standard/', '6', 'KQvKP.rtbz'), 'https://tablebase.lichess.ovh/tables/standard/6-dtz/KQvKP.rtbz');
  assert.deepEqual(TB_SETS.map(x => x.men), [5, 6]);
});

test('le 6 pezzi portano con sé quelle fino a 5: tutti i file al loro posto, controllati, e niente temporanei', async () => {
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
  assert.deepEqual(JSON.parse(readFileSync(join(reg.dir, 'motori.json'), 'utf8')).tablebase, { sets: ['345', '6'] }, 'salvato');
  await m.installTb('345'); assert.equal(s.hits.length, 5, 'già installate: niente da scaricare');
});

test('download interrotto: si riprende dal file che mancava, senza riscaricare gli altri', async () => {
  const t = tables(), files = site(t), missing = files['/3-4-5-dtz/KRvK.rtbz'];
  delete files['/3-4-5-dtz/KRvK.rtbz'];
  const { s, reg, m, dir } = await setup(t, files);
  await m.installTb('345');
  assert.match(m.state().tasks[0].error!, /404/);
  assert.deepEqual(reg.data.tablebase, { sets: [], next: { set: '345', i: 1 } });
  assert.deepEqual(readdirSync(dir), ['KRvK.rtbw']);
  assert.equal(m.state().tablebase.men, 0); assert.equal(m.state().tablebase.sets[0].partial, 1);
  files['/3-4-5-dtz/KRvK.rtbz'] = missing; s.hits.length = 0;
  await m.installTb('345');
  assert.deepEqual(s.hits, ['/3-4-5-dtz/KRvK.rtbz', '/3-4-5-wdl/KPvK.rtbw']);
  assert.deepEqual(reg.data.tablebase, { sets: ['345'] });
  // Anche dopo aver riaperto l'app.
  const again = new Registry(reg.dir); assert.deepEqual(again.data.tablebase, { sets: ['345'] });
});

test('un file diverso da quello atteso non entra, e il download si può annullare', async () => {
  const t = tables(); t['345'][1] = ['KRvK.rtbz', t['345'][1][1], '0'.repeat(64)];
  const { m, reg, dir } = await setup(t);
  await m.installTb('345');
  assert.match(m.state().tasks[0].error!, /SHA-256/);
  assert.deepEqual(readdirSync(dir), ['KRvK.rtbw']); assert.deepEqual(reg.data.tablebase?.next, { set: '345', i: 1 });
  assert.deepEqual(readdirSync(join(reg.dir, 'tmp')), []);
  m.cancel('tablebase'); assert.deepEqual(m.state().tasks, []);
  const p = m.installTb('345'); m.cancel('tablebase'); await p;
  assert.deepEqual(m.state().tasks, []); assert.equal(m.state().tablebase.men, 0);
});

test('togliere le 6 pezzi lascia le altre; togliere quelle fino a 5 toglie tutto', async () => {
  const { m, reg, dir } = await setup();
  await m.installTb('6');
  await m.removeTb('6');
  assert.deepEqual(reg.data.tablebase, { sets: ['345'] }); assert.deepEqual(readdirSync(dir).sort(), ['KPvK.rtbw', 'KRvK.rtbw', 'KRvK.rtbz']);
  await m.removeTb('345');
  assert.equal(reg.data.tablebase, undefined); assert.ok(!existsSync(dir));
});

test('le ricevono solo i motori di scacchi (non Maia, non gli altri giochi, non chi ne ha già altre), e i motori ripartono', async () => {
  const reg = new Registry(tmp()), m = new Manager(reg, linux, {}, { tables: tables(), base: 'http://127.0.0.1:1/' });
  const sf: Entry = { ...fake('sf'), slot: 1 }, dir = join(reg.dir, 'tablebase');
  assert.deepEqual(entryOptions(reg, sf), {});
  reg.data.tablebase = { sets: ['345'] };
  assert.deepEqual(entryOptions(reg, sf), { SyzygyPath: dir, SyzygyPaths: dir });
  assert.deepEqual(entryOptions(reg, { ...sf, game: 'xiangqi' }), {});
  assert.deepEqual(entryOptions(reg, { ...sf, nodes: 1 }), {});
  assert.deepEqual(entryOptions(reg, { ...sf, options: { SyzygyPath: '/mie' } }), { SyzygyPath: '/mie' });
  reg.data.tablebase = { sets: [], next: { set: '345', i: 2 } };
  assert.deepEqual(entryOptions(reg, sf), {}, 'a metà non valgono');
  void m;
});

test('in analisi il motore riceve la cartella, e l\'app sa fin dove arrivano', async () => {
  const t = await setup(), log = join(tmp(), 'log'), got: ServerMsg[] = [];
  t.reg.put(fake('sf', 'Stockfish 19', '--log', log));
  const ses = openSession(t.reg, t.m, x => got.push(x));
  const hello = () => got.filter((x): x is Extract<ServerMsg, { t: 'hello' }> => x.t === 'hello').at(-1)!;
  assert.equal(hello().tb, 0); const before = hello().engines[0].rev;
  await t.m.installTb('345');
  await until(() => hello().tb === 5, 'saluto con le tablebase');
  assert.notEqual(hello().engines[0].rev, before, 'il motore riparte con l\'opzione nuova');
  ses.receive({ t: 'analyse', job: 1, fen: '8/8/8/4k3/8/8/8/4K2R w - - 0 1', moves: [], engines: ['sf'], multipv: 1, movetime: 200 });
  await until(() => got.some(x => x.t === 'status' && x.job === 1 && x.status === 'done'), 'analisi');
  assert.ok(logOf(log).includes(`setoption name SyzygyPath value ${t.dir}`), logOf(log).join('\n'));
  ses.close();
});

const snap = (score: Snapshot['lines'][number]['score'], tbhits = 3): Snapshot =>
  ({ lines: [{ mp: 1, depth: 20, seldepth: 20, score, pv: ['e1f2'], pvDepth: 20 }], history: [], nodes: 1, nps: 1, hashfull: 0, tbhits, time: 1 });
const SIDES = { white: 'Bianco', black: 'Nero' };
test('il risultato delle tablebase: vinta, persa, patta; niente se mancano, se ci sono più pezzi o si può arroccare', () => {
  const krk = '8/8/8/4k3/8/8/8/4K2R w - - 0 1';
  assert.deepEqual(tbVerdict(krk, snap({ cp: 20000 }), 5, SIDES), { tone: 'good', text: 'Tablebase: vince il Bianco.' });
  assert.deepEqual(tbVerdict(krk, snap({ cp: -19990 }), 5, SIDES)?.text, 'Tablebase: vince il Nero.');
  assert.deepEqual(tbVerdict(krk, snap({ mate: 12 }), 5, SIDES)?.text, 'Tablebase: vince il Bianco.');
  assert.deepEqual(tbVerdict(krk, snap({ cp: 0 }), 5, SIDES), { tone: 'plain', text: 'Tablebase: è patta.' });
  assert.equal(tbVerdict(krk, snap({ cp: -29 }), 5, SIDES), null, 'vittoria resa incerta dalle 50 mosse');
  assert.equal(tbVerdict(krk, snap({ cp: 20000 }, 0), 5, SIDES), null, 'il motore non le ha usate');
  assert.equal(tbVerdict(krk, snap({ cp: 20000 }), 0, SIDES), null, 'non installate');
  assert.equal(tbVerdict('8/8/8/4k3/8/8/2PPP3/4K2R w - - 0 1', snap({ cp: 20000 }), 5, SIDES), null, 'sei pezzi');
  assert.equal(tbVerdict('8/8/8/4k3/8/8/8/4K2R w K - 0 1', snap({ cp: 20000 }), 5, SIDES), null, 'arrocco possibile');
  assert.equal(tbVerdict(krk, undefined, 5, SIDES), null);
  assert.deepEqual([fmtScore({ cp: 20000 }), fmtScore({ cp: -TB_CP }), fmtScore({ cp: 18999 })], ['+TB', '−TB', '+190']);
});

const bin = new URL('../engines/stockfish-19', import.meta.url).pathname;
test('con lo Stockfish vero e tre tablebase piccole: vinta e patta esatte', { skip: !existsSync(bin), timeout: 30000 }, async () => {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  cpSync(FIX, join(reg.dir, 'tablebase'), { recursive: true }); reg.data.tablebase = { sets: ['345'] };
  reg.put({ id: 'stockfish', name: 'Stockfish 19', path: bin, stockfish: true });
  reg.data.threads = 1;
  const ses = openSession(reg, new Manager(reg, linux, {}, { tables: tables(), base: 'http://127.0.0.1:1/' }), x => got.push(x));
  const run = async (job: number, fen: string) => {
    ses.receive({ t: 'analyse', job, fen, moves: [], engines: ['stockfish'], multipv: 1, movetime: 300 });
    await until(() => got.some(x => x.t === 'status' && x.job === job && x.status === 'done'), 'analisi', 15000);
    return got.filter((x): x is Extract<ServerMsg, { t: 'snap' }> => x.t === 'snap' && x.job === job).at(-1)!.snap;
  };
  const win = await run(1, '8/8/8/4k3/8/8/8/4K2R w - - 0 1');
  assert.equal(tbVerdict('8/8/8/4k3/8/8/8/4K2R w - - 0 1', win, 5, SIDES)?.text, 'Tablebase: vince il Bianco.');
  // Re e pedone contro re, col re nero davanti al pedone: patta.
  const draw = await run(2, '8/8/8/8/8/4k3/4P3/4K3 w - - 0 1');
  assert.equal(tbVerdict('8/8/8/8/8/4k3/4P3/4K3 w - - 0 1', draw, 5, SIDES)?.text, 'Tablebase: è patta.');
  ses.close();
});
