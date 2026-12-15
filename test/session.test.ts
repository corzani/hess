import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { START, alive, fake, logOf, sleep, tmp, until } from './support/util.ts';

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
function setup(...entries: Omit<Entry, 'slot'>[]) {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  for (const e of entries) reg.put(e);
  reg.data.threads = Math.min(reg.data.threads, 4);
  const mgr = new Manager(reg), s = openSession(reg, mgr, m => got.push(m));
  const all = <T extends ServerMsg['t']>(t: T) => got.filter((m): m is Msg<T> => m.t === t);
  const wait = <T extends ServerMsg['t']>(t: T, ok: (m: Msg<T>) => boolean = () => true) => until(() => all(t).find(ok), `messaggio ${t}`);
  const analyse = (job: number, o: Partial<Extract<ClientMsg, { t: 'analyse' }>> = {}) => s.receive({ t: 'analyse', job, fen: START, moves: [], engines: entries.map(e => e.id), multipv: 2, movetime: 150, ...o });
  return { reg, mgr, s, got, all, wait, analyse };
}

test('il saluto elenca i motori e dice quale risponde alle domande brevi', () => {
  const t = setup(fake('a', 'Reckless 1'), fake('sf'), { ...fake('x'), path: '/non/esiste' });
  const h = t.all('hello')[0];
  assert.deepEqual(h.engines.map(e => [e.id, e.available, e.slot]), [['a', true, 1], ['sf', true, 2], ['x', false, 3]]);
  assert.deepEqual(h.aux, { chess: 'sf' });
  t.s.close();
});
test('analisi con due motori: i thread si dividono, i punteggi sono sempre del bianco', async () => {
  const dir = tmp(), l1 = join(dir, '1'), l2 = join(dir, '2');
  const t = setup(fake('a', 'Reckless 1', '--log', l1), fake('sf', 'Stockfish 19', '--log', l2));
  t.reg.data.threads = 4;
  // Nero al tratto con una donna in meno: per il motore è −900, per noi deve essere +900.
  t.analyse(1, { fen: 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1' });
  await t.wait('status', m => m.engine === 'a' && m.status === 'done'); await t.wait('status', m => m.engine === 'sf' && m.status === 'done');
  for (const id of ['a', 'sf']) assert.deepEqual(t.all('snap').filter(m => m.engine === id).at(-1)!.snap.lines[0].score, { cp: 900 });
  for (const l of [l1, l2]) assert.ok(logOf(l).includes('setoption name Threads value 2'));
  t.s.close();
});
test('valori assurdi dalla pagina vengono riportati nei limiti', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { multipv: 9999, movetime: 1 }); await t.wait('status', m => m.status === 'done');
  assert.ok(logOf(log).includes('setoption name MultiPV value 8'));
  assert.ok(logOf(log).includes('go movetime 100'));
  t.s.close();
});
test('mosse illegali e FEN rotte: un errore leggibile, e il motore non le vede', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { moves: ['e2e5'] }); assert.match((await t.wait('error')).message, /mossa illegale: e2e5/);
  t.analyse(2, { fen: 'pippo' }); await until(() => t.all('error').length === 2, 'secondo errore');
  assert.deepEqual(logOf(log), []);
  t.s.close();
});
test('a partita finita nessun motore viene interrogato (PlentyChess ci andava in crash)', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'] });
  t.analyse(2, { fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1' });
  await sleep(150);
  assert.deepEqual(logOf(log), []); assert.deepEqual(t.all('error'), []);
  t.s.close();
});
test('un motore spento viene chiuso, gli altri continuano', async () => {
  const dir = tmp(), l1 = join(dir, '1'), l2 = join(dir, '2');
  const t = setup(fake('a', 'Reckless 1', '--log', l1), fake('b', 'Viridithas 1', '--log', l2));
  t.analyse(1, { movetime: null }); await t.wait('snap', m => m.engine === 'a'); await t.wait('snap', m => m.engine === 'b');
  t.analyse(2, { movetime: null, engines: ['b'] }); await t.wait('snap', m => m.job === 2);
  await until(() => !alive(l1).length, 'motore spento'); assert.equal(alive(l2).length, 1);
  t.s.close(); await until(() => !alive(l2).length, 'tutto chiuso');
});
test('minaccia: si vede la mossa dell\'avversario, e sotto scacco si spiega perché no', async () => {
  const t = setup(fake('sf'));
  // Tocca al bianco, ma se toccasse al nero prenderebbe la donna in d4.
  t.s.receive({ t: 'threat', job: 1, fen: 'rnbqkbnr/ppp1pppp/8/4p3/3Q4/8/PPP1PPPP/RNB1KBNR w KQkq - 0 1' });
  const r = (await t.wait('threat')).threat!;
  assert.equal(r.pv[0], 'd8d4');
  assert.ok('cp' in r.before && 'cp' in r.after && r.after.cp < r.before.cp);
  t.s.receive({ t: 'threat', job: 2, fen: '4k3/8/8/8/7b/8/8/4K3 w - - 0 1' });
  assert.match((await t.wait('threat', m => m.job === 2)).reason!, /scacco/);
  t.s.close();
});
test('valore pezzi: positivo per entrambi i colori, re escluso, e senza "eval" si perde solo il confronto fra case', async () => {
  const t = setup(fake('sf'));
  t.s.receive({ t: 'xray', job: 1, fen: START });
  const v = (await t.wait('xray')).values!;
  assert.deepEqual([v.d1, v.d8, v.c2, v.b8, v.e1], [9, 9, 1, 3, undefined]);
  assert.equal(Object.keys(v).length, 30);
  const x = t.all('xray')[0]; assert.ok(x.values);
  assert.ok(Object.keys(x.there.d8).length > 20 && Object.values(x.there.d8).every(n => n === 9));
  assert.equal(x.opening.queen, 9); assert.equal(x.opening.rook, 5);
  t.s.close();
  for (const e of [{ ...fake('sf', 'Stockfish 20', '--eval', 'none'), noEval: true }, fake('sf', 'Stockfish 20', '--eval', 'new')]) {
    const n = setup(e); n.s.receive({ t: 'xray', job: 1, fen: START });
    const y = await n.wait('xray'); assert.ok(y.values, 'il valore resta'); assert.deepEqual([y.compared, y.values.d8, y.there, y.opening.queen], [false, 9, {}, 9]);
    assert.deepEqual(n.all('error'), []); n.s.close();
  }
});
test('controprova: dopo la mossa si scopre la ripresa che il motore non vedeva', async () => {
  const t = setup(fake('sf'));
  const fen = 'rnbqkbnr/ppp1pppp/8/3p4/8/3Q4/PPPP1PPP/RNB1KBNR w KQkq - 0 1'; // Dxd5 prende un pedone e perde la donna
  t.analyse(1, { fen, movetime: 100 }); await t.wait('status', m => m.status === 'done');
  const top = t.all('snap').at(-1)!.snap.lines[0];
  assert.equal(top.pv[0], 'd3d5');
  t.s.receive({ t: 'verify', job: 1, fen, move: top.pv[0] });
  const r = await t.wait('verify');
  assert.equal(r.reply[0], 'd8d5');
  assert.ok('cp' in r.score && 'cp' in top.score && top.score.cp - r.score.cp === 900);
  t.s.close();
});
test('controprova di una mossa che chiude la partita: risponde comunque', async () => {
  const t = setup(fake('sf'));
  t.s.receive({ t: 'verify', job: 1, fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', move: 'd8h4' });
  assert.deepEqual((await t.wait('verify')).score, { mate: -1 });
  t.s.receive({ t: 'verify', job: 2, fen: '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', move: 'f1f7' });
  assert.deepEqual((await t.wait('verify', m => m.job === 2)).score, { cp: 0 });
  t.s.close();
});
test('revisione: un punto per ogni posizione, matto finale compreso', async () => {
  const t = setup(fake('sf'));
  t.s.receive({ t: 'review', job: 5, fen: START, moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'], nodes: 10_000 });
  assert.equal((await t.wait('review-end')).error, undefined);
  const p = t.all('review');
  assert.deepEqual(p.map(m => [m.point.ply, m.total]), [[0, 5], [1, 5], [2, 5], [3, 5], [4, 5]]);
  assert.deepEqual(p[3].point.score, { mate: -1 }); assert.equal(p[3].point.best, 'd8h4');
  assert.deepEqual(p[4].point.score, { mate: -1 });
  assert.ok(p[0].point.second);
  t.s.close();
});
test('revisione fermata: non arriva più nulla; con una mossa illegale si chiude con l\'errore', async () => {
  const t = setup(fake('sf')), moves = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'];
  t.s.receive({ t: 'review', job: 1, fen: START, moves, nodes: 10_000 }); await t.wait('review');
  t.s.receive({ t: 'review-stop' }); await sleep(120);
  const n = t.all('review').length; await sleep(150);
  assert.equal(t.all('review').length, n); assert.ok(n < moves.length + 1); assert.equal(t.all('review-end').length, 0);
  t.s.receive({ t: 'review', job: 2, fen: START, moves: ['a1a8'], nodes: 10_000 });
  assert.match((await t.wait('review-end', m => m.job === 2)).error!, /illegale/);
  t.s.close();
});
test('senza Stockfish le domande brevi spiegano cosa manca', async () => {
  const t = setup(fake('a', 'Reckless 1'));
  assert.deepEqual(t.all('hello')[0].aux, {});
  t.s.receive({ t: 'threat', job: 1, fen: START });
  assert.match((await t.wait('error')).message, /serve Stockfish/);
  t.s.close();
});
test('impostazioni cambiate: il motore riparte con quelle nuove e la pagina lo viene a sapere', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { movetime: null }); await t.wait('snap');
  const before = t.all('hello')[0].engines[0].rev;
  await t.mgr.loadOptions('sf');
  t.s.receive({ t: 'mgr-config', id: 'sf', option: { name: 'UCI_Elo', value: '1800' } });
  await until(() => t.all('hello').length === 2, 'nuovo saluto');
  assert.notEqual(t.all('hello')[1].engines[0].rev, before);
  t.analyse(2); await t.wait('status', m => m.job === 2 && m.status === 'done');
  assert.ok(logOf(log).includes('setoption name UCI_Elo value 1800'));
  t.s.close(); await until(() => !alive(log).length, 'nessun processo rimasto');
});
test('lo stato della finestra motori arriva solo mentre è aperta', async () => {
  const t = setup(fake('sf'));
  t.mgr.refresh = async () => {}; // niente rete
  t.s.receive({ t: 'mgr-settings', threads: 1, hash: 64 }); assert.equal(t.all('mgr').length, 0);
  t.s.receive({ t: 'mgr-open' }); assert.equal(t.all('mgr').length, 1);
  t.s.receive({ t: 'mgr-settings', threads: 1, hash: 128 }); assert.equal(t.all('mgr').at(-1)!.state.hash, 128);
  const n = t.all('mgr').length;
  t.s.receive({ t: 'mgr-close' }); t.s.receive({ t: 'mgr-settings', threads: 1, hash: 64 });
  assert.equal(t.all('mgr').length, n);
  t.s.close();
});
test('sessione chiusa: muta, sorda e senza processi', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { movetime: null }); t.s.receive({ t: 'xray', job: 1, fen: START }); await t.wait('snap');
  t.s.close();
  const n = t.got.length;
  t.analyse(2); t.reg.commit(); await sleep(200);
  assert.equal(t.got.length, n);
  await until(() => !alive(log).length, 'processi chiusi');
});
