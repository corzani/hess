import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { humanDelay, pickHuman } from '../core/opponent.ts';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry, type NewEntry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import type { ClientMsg, GoTimes, ServerMsg } from '../shared/types.ts';
import { lastOwnMove, opponentLabel, outcome, resigned, verdict } from '../src/lib/play.ts';
import { addMove, mainline, newTree, pathTo, type TreeNode } from '../src/lib/tree.ts';
import { chess } from '../shared/games/chess.ts';
import { START, alive, dfake, fake, logOf, maias, sleep, tmp, until } from './support/util.ts';

/** Plays the moves from the given position and returns the path up to the last one. */
function line(moves: string[], fen?: string): TreeNode[] {
  let n = newTree(chess, fen).root;
  for (const u of moves) { const c = addMove(chess, n, u); assert.ok(c, `move ${u}`); n = c; }
  return pathTo(n);
}

test('game end: mate, stalemate, material, repetition, 50 moves', () => {
  assert.deepEqual(outcome(chess, line(['f2f3', 'e7e5', 'g2g4', 'd8h4'])), { score: '0-1', why: 'CHECKMATE' });
  assert.deepEqual(outcome(chess, line([], '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')), { score: '1/2-1/2', why: 'STALEMATE' });
  assert.equal(outcome(chess, line(['e1e2'], '4k3/8/8/8/8/8/8/4K1N1 w - - 0 1'))!.why, 'INSUFFICIENT_MATERIAL_TO_MATE');
  const dance = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  assert.equal(outcome(chess, line(dance)), null, 'twice is not enough');
  assert.equal(outcome(chess, line([...dance, ...dance]))!.why, 'THREEFOLD_REPETITION');
  assert.equal(outcome(chess, line(['a1a2'], '4k3/8/8/8/8/8/8/R3K3 w - - 99 80'))!.why, 'N50_MOVES_WITHOUT_CAPTURES_OR');
  assert.equal(outcome(chess, line(['a1a2'], '4k3/8/8/8/8/8/8/R3K3 w - - 40 80')), null);
  // Mate on the hundredth ply: the mate counts.
  assert.equal(outcome(chess, line(['a1a8'], '6k1/5ppp/8/8/8/8/8/R5K1 w - - 99 80'))!.why, 'CHECKMATE');
});

test('who won, seen by the player; resigning', () => {
  assert.equal(verdict({ score: '1-0', why: '' }, 'white'), 'won');
  assert.equal(verdict({ score: '1-0', why: '' }, 'black'), 'lost');
  assert.equal(verdict({ score: '1/2-1/2', why: '' }, 'black'), 'draw');
  assert.deepEqual(resigned('white'), { score: '0-1', why: 'YOU_RESIGNED' });
  assert.equal(verdict(resigned('black'), 'black'), 'lost');
});

test('take back: finds the user\'s last move, even if the computer has not answered yet', () => {
  const t = newTree(chess);
  let n = t.root;
  for (const u of ['e2e4', 'e7e5', 'g1f3']) n = addMove(chess, n, u)!;
  const l = mainline(t.root);
  assert.equal(lastOwnMove(chess, l, 'white')!.uci, 'g1f3');
  assert.equal(lastOwnMove(chess, l, 'black')!.uci, 'e7e5');
  assert.equal(lastOwnMove(chess, [t.root], 'white'), undefined);
});

test('Maia: draws at random with its weights, without the moves almost never played', () => {
  const p = { a: 60, b: 30, c: 6, d: 3, e: 1 };
  assert.equal(pickHuman(p, () => 0), 'a');
  assert.equal(pickHuman(p, () => 0.7), 'b');
  assert.equal(pickHuman(p, () => 0.999), 'c');
  const seen = new Set(Array.from({ length: 400 }, () => pickHuman(p)));
  assert.deepEqual([...seen].sort(), ['a', 'b', 'c']);
  assert.equal(pickHuman({ x: 2, y: 4 }, () => 0.9), 'y', 'all under 5%: the most likely');
  assert.throws(() => pickHuman({}));
});

test('opponent names', () => {
  const engines = [{ id: 'sf', name: 'Stockfish 19', available: true, slot: 1, rev: '', human: false, game: 'chess' as const }];
  assert.equal(opponentLabel({ kind: 'maia', elo: 1500 }, engines), 'Maia 1500');
  assert.equal(opponentLabel({ kind: 'engine', id: 'sf', elo: 1800 }, engines), 'Stockfish 19 (Elo 1800)');
  assert.equal(opponentLabel({ kind: 'engine', id: 'sf' }, engines), 'Stockfish 19');
});

type Played = Extract<ServerMsg, { t: 'played' }>;
function setup(...entries: NewEntry[]) {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  for (const e of entries) reg.put(e);
  reg.update(d => ({ ...d, threads: Math.min(d.threads, 4) }));
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const play = (job: number, opponent: Extract<ClientMsg, { t: 'play' }>['opponent'], moves: string[] = [], fen = START, clock?: GoTimes) => s.receive({ t: 'play', job, fen, moves, opponent, ...(clock ? { clock } : {}) });
  const reply = (job: number) => until(() => got.find((m): m is Played => m.t === 'played' && m.job === job), `move ${job}`);
  return { reg, s, got, play, reply };
}

test('Stockfish at limited strength: asks for the Elo, answers with a legal move, in its own process', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.play(1, { kind: 'engine', id: 'sf', elo: 1800 }, ['e2e4']);
  const r = await t.reply(1);
  assert.match(r.move!, /^[a-h][1-8][a-h][1-8]$/);
  const l = logOf(log);
  assert.ok(l.includes('setoption name UCI_LimitStrength value true') && l.includes('setoption name UCI_Elo value 1800'));
  assert.ok(l.includes(`position fen ${START} moves e2e4`) && l.includes('go movetime 1000'));
  // Full strength in the same process: the limit must be removed.
  t.play(2, { kind: 'engine', id: 'sf' }, ['e2e4', r.move!, 'g1f3']);
  await t.reply(2);
  assert.equal(logOf(log).filter(x => x.startsWith('pid')).length, 1);
  assert.equal(logOf(log).filter(x => x === 'setoption name UCI_LimitStrength value false').length, 1);
  // An Elo out of range is brought back within Stockfish's limits.
  t.play(3, { kind: 'engine', id: 'sf', elo: 500 }); await t.reply(3);
  assert.ok(logOf(log).includes('setoption name UCI_Elo value 1320'));
  t.s.close(); await until(() => !alive(log).length, 'engine closed');
});

test('an engine that is not Stockfish plays at full strength, with its own options (the Leela net)', async () => {
  const d = tmp(), log = join(d, 'l'), net = join(d, 't1.pb.gz'); writeFileSync(net, '');
  const t = setup({ ...fake('lc0', 'Lc0 v0.32.1', '--log', log, '--weights'), options: { WeightsFile: net, UCI_Elo: '1500' } });
  t.play(1, { kind: 'engine', id: 'lc0', elo: 1500 });
  assert.ok((await t.reply(1)).move);
  const l = logOf(log);
  assert.ok(l.includes(`setoption name WeightsFile value ${net}`));
  assert.ok(!l.some(x => x.includes('UCI_Elo') || x.includes('UCI_LimitStrength')), 'no limited strength');
  t.s.close();
});

test('Maia plays one of the moves a person would play', async () => {
  const d = tmp(), log = join(d, 'log'), t = setup(...maias(d, [1100, 1500], '--log', log));
  const seen = new Set<string>();
  for (let job = 1; job <= 12; job++) { t.play(job, { kind: 'maia', elo: 1500 }); seen.add((await t.reply(job)).move!); }
  // The fake Maia 1500 gives 60% and 40% to the first two moves in the ranking, zero to the others.
  assert.ok(seen.size >= 1 && seen.size <= 2, [...seen].join());
  assert.ok(logOf(log).some(l => l.includes('maia-1500')));
  t.play(20, { kind: 'maia', elo: 1900 });
  assert.match((await t.reply(20)).reason!, /Maia 1900 net is not installed/);
  t.s.close();
});

test('errors: engine removed, game over, illegal moves', async () => {
  const t = setup(fake('sf'));
  t.play(1, { kind: 'engine', id: 'missing' });
  assert.match((await t.reply(1)).reason!, /no longer installed/);
  t.play(2, { kind: 'engine', id: 'sf' }, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  await sleep(200); assert.ok(!t.got.some(m => m.t === 'played' && m.job === 2), 'no answer once the game is over');
  t.play(3, { kind: 'engine', id: 'sf' }, ['e2e5']);
  await until(() => t.got.find(m => m.t === 'error'), 'error'); assert.ok(!t.got.some(m => m.t === 'played' && m.job === 3));
  t.s.close();
});

test('if the engine is updated while thinking, the new one answers', async () => {
  const d = tmp(), l1 = join(d, '1'), l2 = join(d, '2'), t = setup(fake('sf', 'Stockfish 19', '--log', l1));
  t.play(1, { kind: 'engine', id: 'sf', elo: 2000 });
  await until(() => logOf(l1).includes('go movetime 1000'), 'sta pensando');
  t.reg.put({ ...fake('sf', 'Stockfish 19', '--log', l2) });
  assert.ok((await t.reply(1)).move);
  assert.ok(logOf(l2).includes('go movetime 1000'));
  await until(() => !alive(l1).length, 'the old one is closed');
  t.s.close();
});

test('with the clock the engine gets both times and manages its own; without, a second per move', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  t.play(1, { kind: 'engine', id: 'sf', elo: 1800 }, ['e2e4'], START, { wtime: 177000, btime: 180000, winc: 2000, binc: 2000 });
  assert.ok((await t.reply(1)).move);
  assert.ok(logOf(log).includes('go wtime 177000 btime 180000 winc 2000 binc 2000'), logOf(log).join('\n'));
  assert.ok(!logOf(log).includes('go movetime 1000'));
  t.s.close();
});

test('Maia with the clock: takes the time a person would, then answers', async () => {
  const d = tmp(), t = setup(...maias(d, [1500]));
  t.play(1, { kind: 'maia', elo: 1500 });
  const t0 = Date.now(); assert.ok((await t.reply(1)).move); const fast = Date.now() - t0;
  // 3 minutes on the clock, after the opening moves: at least the 0.4 s minimum, well under a fifth of the time.
  const moves = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6', 'd2d3', 'f8c5', 'c2c3', 'd7d6', 'b1d2', 'a7a6', 'h2h3', 'h7h6', 'e1g1', 'e8g8'];
  t.play(2, { kind: 'maia', elo: 1500 }, moves, START, { wtime: 30000, btime: 30000, winc: 0, binc: 0 });
  const t1 = Date.now(); assert.ok((await t.reply(2)).move); const slow = Date.now() - t1;
  assert.ok(slow >= 400 && slow < 6000 + fast, `${slow} ms`);
  t.s.close();
});

test('human times: quick on obvious moves and in the opening, longer when unsure, quick when short of time', () => {
  const mid = { elo: 1500, ply: 40, left: 300_000, inc: 0 }, even = () => 0.5;
  const obvious = humanDelay({ a: 95, b: 5 }, mid, even), unsure = humanDelay({ a: 25, b: 25, c: 25, d: 25 }, mid, even);
  assert.ok(unsure > obvious * 2, `${obvious} ${unsure}`);
  assert.ok(humanDelay({ a: 25, b: 25, c: 25, d: 25 }, { ...mid, ply: 4 }, even) < unsure / 2, 'the opening goes quickly');
  assert.ok(humanDelay({ a: 25, b: 25, c: 25, d: 25 }, { ...mid, elo: 1900 }, even) > humanDelay({ a: 25, b: 25, c: 25, d: 25 }, { ...mid, elo: 1100 }, even), 'stronger levels stop longer');
  assert.ok(humanDelay({ a: 25, b: 25, c: 25, d: 25 }, { ...mid, inc: 10_000 }, even) > unsure, 'the increment is used');
  // never more than a fifth of the time left, nor a minute and a half
  for (const left of [1000, 5000, 20_000, 3_600_000]) for (const r of [0, 0.5, 0.999])
    assert.ok(humanDelay({ a: 10, b: 10 }, { ...mid, left }, () => r) <= Math.min(left / 5, 90_000), `${left} ${r}`);
  assert.ok(humanDelay({ a: 25, b: 25 }, { ...mid, left: 3000 }, even) <= 600, 'short of time it plays quickly');
  // chance changes the time, but within limits (at the extremes about half and twice)
  const lo = humanDelay({ a: 50, b: 50 }, mid, () => 0), hi = humanDelay({ a: 50, b: 50 }, mid, () => 0.999);
  assert.ok(lo < hi && hi < lo * 4.5, `${lo} ${hi}`);
});

test('human times are those of a person: seconds in the opening, tens of seconds only in hard middlegames', () => {
  const unsure = { a: 30, b: 25, c: 25, d: 20 }, obvious = { a: 90, b: 10 };
  const between = (ms: number, lo: number, hi: number, what: string) => assert.ok(ms >= lo * 1000 && ms <= hi * 1000, `${what}: ${ms} ms`);
  for (const r of [0.2, 0.5, 0.8]) {
    const luck = () => r;
    // 30+0, move 4 with the net unsure (the 36 seconds seen in a real game were far too many)
    between(humanDelay(unsure, { elo: 1500, ply: 6, left: 1_790_000, inc: 0 }, luck), 2, 10, '30+0, move 4');
    between(humanDelay(unsure, { elo: 1500, ply: 50, left: 1_200_000, inc: 0 }, luck), 15, 60, '30+0, hard middlegame');
    between(humanDelay(obvious, { elo: 1500, ply: 50, left: 1_200_000, inc: 0 }, luck), 5, 20, '30+0, obvious middlegame move');
    between(humanDelay(unsure, { elo: 1500, ply: 40, left: 120_000, inc: 2000 }, luck), 2, 12, '3+2, middlegame');
    between(humanDelay(unsure, { elo: 1500, ply: 2, left: 180_000, inc: 2000 }, luck), 0.4, 3, '3+2, first moves');
  }
});

test('a hint: the auxiliary engine\'s best line from the position of the game; nothing to suggest when the game is over', async () => {
  const t = setup(fake('sf'));
  t.s.receive({ t: 'hint', job: -5, fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2' });
  const h = await until(() => t.got.find((m): m is Extract<ServerMsg, { t: 'hint' }> => m.t === 'hint' && m.job === -5), 'hint');
  assert.ok(h.pv && /^[a-h][1-8][a-h][1-8]/.test(h.pv[0]), JSON.stringify(h));
  t.s.receive({ t: 'hint', job: -6, fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3' });
  const over = await until(() => t.got.find((m): m is Extract<ServerMsg, { t: 'hint' }> => m.t === 'hint' && m.job === -6), 'hint after mate');
  assert.deepEqual(over, { t: 'hint', job: -6, pv: null, reason: 'The game is over: there is nothing left to analyse.' });
  t.s.close();
});

test('draughts with a clock: Scan (Hub) gets a time per move from the clock of the side to move', async () => {
  const log = join(tmp(), 'l'), t = setup(dfake('scan', '--log', log));
  t.s.receive({ t: 'play', job: 1, fen: 'W:W31-50:B1-20', moves: [], opponent: { kind: 'engine', id: 'scan' }, game: 'draughts', clock: { wtime: 60000, btime: 60000, winc: 1000, binc: 1000 } });
  await t.reply(1);
  assert.ok(logOf(log).includes('level move-time=3.2'), logOf(log).join(' | '));
  t.s.close();
});

test('engine matches: each seat has its own process, kept between moves; the time per move is the one chosen', async () => {
  const la = join(tmp(), 'a'), lb = join(tmp(), 'b'), t = setup(fake('a', 'Stockfish 19', '--log', la), fake('b', 'Other 1', '--log', lb));
  const at = (job: number, seat: number, id: string, moves: string[]) => t.s.receive({ t: 'play', job, fen: START, moves, opponent: { kind: 'engine', id }, seat, movetime: 100 });
  at(1, 0, 'a', []); const m1 = (await t.reply(1)).move!;
  at(2, 1, 'b', [m1]); const m2 = (await t.reply(2)).move!;
  at(3, 0, 'a', [m1, m2]); await t.reply(3);
  assert.equal(logOf(la).filter(x => x.startsWith('pid')).length, 1, 'seat 0 kept its process');
  assert.equal(logOf(lb).filter(x => x.startsWith('pid')).length, 1);
  assert.ok(logOf(la).includes('go movetime 100') && logOf(lb).includes('go movetime 100'));
  // The same engine in both seats (a match against itself at another level): two processes.
  at(4, 1, 'a', [m1]); await t.reply(4);
  assert.equal(logOf(la).filter(x => x.startsWith('pid')).length, 2);
  t.s.close();
  await until(() => !alive(la).length && !alive(lb).length, 'all the seats closed');
});
