import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry, type NewEntry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { START, alive, fake, logOf, sleep, tmp, until } from './support/util.ts';

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
function setup(...entries: NewEntry[]) {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  for (const e of entries) reg.put(e);
  reg.update(d => ({ ...d, threads: Math.min(d.threads, 4) }));
  const mgr = new Manager(reg), s = openSession(reg, mgr, m => got.push(m));
  const all = <T extends ServerMsg['t']>(t: T) => got.filter((m): m is Msg<T> => m.t === t);
  const wait = <T extends ServerMsg['t']>(t: T, ok: (m: Msg<T>) => boolean = () => true) => until(() => all(t).find(ok), `message ${t}`);
  const analyse = (job: number, o: Partial<Extract<ClientMsg, { t: 'analyse' }>> = {}) => s.receive({ t: 'analyse', job, fen: START, moves: [], engines: entries.map(e => e.id), multipv: 2, movetime: 150, ...o });
  return { reg, mgr, s, got, all, wait, analyse };
}

test('hello lists the engines and says which one answers the quick questions', () => {
  const t = setup(fake('a', 'Reckless 1'), fake('sf'), { ...fake('x'), path: '/does/not/exist' });
  const h = t.all('hello')[0];
  assert.deepEqual(h.engines.map(e => [e.id, e.available, e.slot]), [['a', true, 1], ['sf', true, 2], ['x', false, 3]]);
  assert.deepEqual(h.aux, { chess: 'sf' });
  t.s.close();
});
test('analysis with two engines: threads are shared, scores are always White\'s', async () => {
  const dir = tmp(), l1 = join(dir, '1'), l2 = join(dir, '2');
  const t = setup(fake('a', 'Reckless 1', '--log', l1), fake('sf', 'Stockfish 19', '--log', l2));
  t.reg.update(d => ({ ...d, threads: 4 }));
  // Black to move a queen down: for the engine it is −900, for us it must be +900.
  t.analyse(1, { fen: 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1' });
  await t.wait('status', m => m.engine === 'a' && m.status === 'done'); await t.wait('status', m => m.engine === 'sf' && m.status === 'done');
  for (const id of ['a', 'sf']) assert.deepEqual(t.all('snap').filter(m => m.engine === id).at(-1)!.snap.lines[0].score, { cp: 900 });
  for (const l of [l1, l2]) assert.ok(logOf(l).includes('setoption name Threads value 2'));
  t.s.close();
});
test('absurd values from the page are brought back within limits', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { multipv: 9999, movetime: 1 }); await t.wait('status', m => m.status === 'done');
  assert.ok(logOf(log).includes('setoption name MultiPV value 8'));
  assert.ok(logOf(log).includes('go movetime 100'));
  t.s.close();
});
test('illegal moves and broken FENs: a readable error, and the engine never sees them', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { moves: ['e2e5'] }); assert.match((await t.wait('error')).message, /illegal move: e2e5/);
  t.analyse(2, { fen: 'junk' }); await until(() => t.all('error').length === 2, 'second error');
  assert.deepEqual(logOf(log), []);
  t.s.close();
});
test('once the game is over no engine is asked (PlentyChess crashed on it)', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'] });
  t.analyse(2, { fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1' });
  await sleep(150);
  assert.deepEqual(logOf(log), []); assert.deepEqual(t.all('error'), []);
  t.s.close();
});
test('an engine switched off is closed, the others go on', async () => {
  const dir = tmp(), l1 = join(dir, '1'), l2 = join(dir, '2');
  const t = setup(fake('a', 'Reckless 1', '--log', l1), fake('b', 'Viridithas 1', '--log', l2));
  t.analyse(1, { movetime: null }); await t.wait('snap', m => m.engine === 'a'); await t.wait('snap', m => m.engine === 'b');
  t.analyse(2, { movetime: null, engines: ['b'] }); await t.wait('snap', m => m.job === 2);
  await until(() => !alive(l1).length, 'engine off'); assert.equal(alive(l2).length, 1);
  t.s.close(); await until(() => !alive(l2).length, 'all closed');
});
test('threat: the opponent\'s move is shown, and in check it explains why not', async () => {
  const t = setup(fake('sf'));
  // White to move, but if it were Black's turn it would take the queen on d4.
  t.s.receive({ t: 'threat', job: 1, fen: 'rnbqkbnr/ppp1pppp/8/4p3/3Q4/8/PPP1PPPP/RNB1KBNR w KQkq - 0 1' });
  const r = (await t.wait('threat')).threat!;
  assert.equal(r.pv[0], 'd8d4');
  assert.ok('cp' in r.before && 'cp' in r.after && r.after.cp < r.before.cp);
  t.s.receive({ t: 'threat', job: 2, fen: '4k3/8/8/8/7b/8/8/4K3 w - - 0 1' });
  assert.equal((await t.wait('threat', m => m.job === 2)).reason, 'IN_CHECK_THREAT_IS_ALREADY');
  t.s.close();
});
test('piece values: positive for both colours, king excluded, and without "eval" only the comparison between squares is lost', async () => {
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
    const y = await n.wait('xray'); assert.ok(y.values, 'the value stays'); assert.deepEqual([y.compared, y.values.d8, y.there, y.opening.queen], [false, 9, {}, 9]);
    assert.deepEqual(n.all('error'), []); n.s.close();
  }
});
test('cross-check: after the move the recapture the engine missed shows up', async () => {
  const t = setup(fake('sf'));
  const fen = 'rnbqkbnr/ppp1pppp/8/3p4/8/3Q4/PPPP1PPP/RNB1KBNR w KQkq - 0 1'; // Qxd5 wins a pawn and loses the queen
  t.analyse(1, { fen, movetime: 100 }); await t.wait('status', m => m.status === 'done');
  const top = t.all('snap').at(-1)!.snap.lines[0];
  assert.equal(top.pv[0], 'd3d5');
  t.s.receive({ t: 'verify', job: 1, fen, move: top.pv[0] });
  const r = await t.wait('verify');
  assert.equal(r.reply[0], 'd8d5');
  assert.ok('cp' in r.score && 'cp' in top.score && top.score.cp - r.score.cp === 900);
  t.s.close();
});
test('cross-check of a move that ends the game: it still answers', async () => {
  const t = setup(fake('sf'));
  t.s.receive({ t: 'verify', job: 1, fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', move: 'd8h4' });
  assert.deepEqual((await t.wait('verify')).score, { mate: -1 });
  t.s.receive({ t: 'verify', job: 2, fen: '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', move: 'f1f7' });
  assert.deepEqual((await t.wait('verify', m => m.job === 2)).score, { cp: 0 });
  t.s.close();
});
test('review: one point per position, final mate included', async () => {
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
test('review stopped: nothing more arrives; with an illegal move it ends with the error', async () => {
  const t = setup(fake('sf')), moves = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8'];
  t.s.receive({ t: 'review', job: 1, fen: START, moves, nodes: 10_000 }); await t.wait('review');
  t.s.receive({ t: 'review-stop' }); await sleep(120);
  const n = t.all('review').length; await sleep(150);
  assert.equal(t.all('review').length, n); assert.ok(n < moves.length + 1); assert.equal(t.all('review-end').length, 0);
  t.s.receive({ t: 'review', job: 2, fen: START, moves: ['a1a8'], nodes: 10_000 });
  assert.match((await t.wait('review-end', m => m.job === 2)).error!, /illegal/);
  t.s.close();
});
test('without Stockfish the quick questions explain what is missing', async () => {
  const t = setup(fake('a', 'Reckless 1'));
  assert.deepEqual(t.all('hello')[0].aux, {});
  t.s.receive({ t: 'threat', job: 1, fen: START });
  assert.match((await t.wait('error')).message, /needs Stockfish/);
  t.s.close();
});
test('settings changed: the engine restarts with the new ones and the page learns it', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { movetime: null }); await t.wait('snap');
  const before = t.all('hello')[0].engines[0].rev;
  await t.mgr.loadOptions('sf');
  t.s.receive({ t: 'mgr-config', id: 'sf', option: { name: 'UCI_Elo', value: '1800' } });
  await until(() => t.all('hello').length === 2, 'new hello');
  assert.notEqual(t.all('hello')[1].engines[0].rev, before);
  t.analyse(2); await t.wait('status', m => m.job === 2 && m.status === 'done');
  assert.ok(logOf(log).includes('setoption name UCI_Elo value 1800'));
  t.s.close(); await until(() => !alive(log).length, 'no process left');
});
test('the engine window state arrives only while it is open', async () => {
  const t = setup(fake('sf'));
  t.mgr.refresh = async () => {}; // no network
  t.s.receive({ t: 'mgr-settings', threads: 1, hash: 64 }); assert.equal(t.all('mgr').length, 0);
  t.s.receive({ t: 'mgr-open' }); assert.equal(t.all('mgr').length, 1);
  t.s.receive({ t: 'mgr-settings', threads: 1, hash: 128 }); assert.equal(t.all('mgr').at(-1)!.state.hash, 128);
  const n = t.all('mgr').length;
  t.s.receive({ t: 'mgr-close' }); t.s.receive({ t: 'mgr-settings', threads: 1, hash: 64 });
  assert.equal(t.all('mgr').length, n);
  t.s.close();
});
test('closed session: mute, deaf and without processes', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.analyse(1, { movetime: null }); t.s.receive({ t: 'xray', job: 1, fen: START }); await t.wait('snap');
  t.s.close();
  const n = t.got.length;
  t.analyse(2); t.reg.commit(); await sleep(200);
  assert.equal(t.got.length, n);
  await until(() => !alive(log).length, 'processes closed');
});
