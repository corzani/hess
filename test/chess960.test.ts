import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry, type NewEntry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { chess, chess960Number, chess960Start, is960, posOf, random960 } from '../shared/games/chess.ts';
import { fromEngine, toEngine, type Talk } from '../shared/games/dialect.ts';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { fake, logOf, START, tmp, until } from './support/util.ts';

// King on b1 between the rooks on a1 and h1: long castling is "king takes a1" (b1c1 is a normal king move), short castling "king takes h1".
const RKR = 'rk5r/pppppppp/8/8/8/8/PPPPPPPP/RK5R w KQkq - 0 1';
// Rooks on a and g: 960 while castling with the g rook is possible; without it, a normal position again (e1c1).
const AG = 'r3k1r1/pppppppp/8/8/8/8/PPPPPPPP/R3K1R1 w KQkq - 0 1';

test('Fischer Random: 960 different positions, numbered as usual (518 = the normal one)', () => {
  assert.equal(chess960Start(518), START);
  assert.equal(chess960Start(0).split('/')[0], 'bbqnnrkr');
  assert.equal(chess960Start(959).split('/')[0], 'rkrnnqbb');
  const rows = new Set<string>();
  for (let n = 0; n < 960; n++) {
    const fen = chess960Start(n), row = fen.split('/')[0];
    rows.add(row);
    const b = [...row].flatMap((c, i) => (c === 'b' ? [i % 2] : []));
    assert.notEqual(b[0], b[1], `alfieri su colori diversi: ${n}`);
    assert.match(row, /^[^k]*r[^k]*k[^k]*r[^k]*$/, `king between the rooks: ${n}`);
    assert.equal(chess.fen(fen), fen, 'valid FEN, already in standard form');
    assert.equal(chess960Number(fen), n);
  }
  assert.equal(rows.size, 960);
  for (const bad of [-1, 960, 1.5]) assert.throws(() => chess960Start(bad));
  // At random: never 518, and all the others possible.
  assert.deepEqual([random960(() => 0), random960(() => 517.5 / 959), random960(() => 518 / 959), random960(() => 0.99999)], [0, 517, 519, 959]);
  assert.equal(chess960Number('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'), null);
});

test('Fischer Random: which positions are, and castling is done by moving the king onto the rook', () => {
  assert.ok(!is960(posOf(START)) && is960(posOf(chess960Start(0))) && is960(posOf(RKR)));
  assert.ok(!is960(posOf('rk5r/8/8/8/8/8/8/RK5R w - - 0 1')), 'without castling rights it does not count');
  const long = chess.play(RKR, 'b1a1')!, short = chess.play(RKR, 'b1h1')!, step = chess.play(RKR, 'b1c1')!;
  assert.deepEqual([long.uci, long.san, long.fen.split(' ')[0].split('/')[7]], ['b1a1', 'O-O-O', '2KR3R']);
  assert.deepEqual([short.uci, short.san, short.fen.split(' ')[0].split('/')[7]], ['b1h1', 'O-O', 'R4RK1']);
  assert.deepEqual([step.uci, step.san], ['b1c1', 'Kc1']);
  assert.equal(chess.play(RKR, 'b1g1'), null);
  assert.deepEqual(chess.dests(RKR).get('b1')!.sort(), ['a1', 'c1', 'h1']);
  assert.equal(chess.fromSan(RKR, 'O-O'), 'b1h1'); assert.equal(chess.fromSan(RKR, 'O-O-O'), 'b1a1');
  // In normal chess nothing changes: e1g1, and the king may also go onto the rook.
  assert.equal(chess.play('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1h1')!.uci, 'e1g1');
  // With the g rook gone, the castling left is normal: back to e1c1.
  const ag = chess.play(chess.play(AG, 'g1f1')!.fen, 'g8f8')!.fen;
  assert.ok(is960(posOf(AG)) && !is960(posOf(ag)));
  assert.equal(chess.play(ag, 'e1a1')!.uci, 'e1c1');
});

test('Fischer Random in PGN: Variant "Chess960" with the FEN, and it reads back', () => {
  const start = chess960Start(0);
  const text = chess.writeGame({ headers: new Map(), start, moves: [{ san: 'g4', children: [] }] });
  assert.match(text, /\[Variant "Chess960"\]/); assert.match(text, /\[FEN "bbqnnrkr\/pppppppp\/8\/8\/8\/8\/PPPPPPPP\/BBQNNRKR w KQkq - 0 1"\]/);
  const [g] = chess.readGames(text);
  assert.equal(g.start, start); assert.equal(g.moves[0].san, 'g4');
  assert.doesNotMatch(chess.writeGame({ headers: new Map(), start: START, moves: [] }), /Variant/);
  const [h] = chess.readGames(`[Variant "Chess960"]\n[FEN "${RKR}"]\n\n1. O-O O-O-O *`);
  assert.equal(chess.fromSan(h.start!, h.moves[0].san), 'b1h1');
});

test('chess engines and Fischer Random: UCI_Chess960 on only when needed, castling "king takes rook" in and out', () => {
  const talk: Talk = {};
  assert.equal(toEngine(undefined, `position fen ${START} moves e2e4`, talk), `position fen ${START} moves e2e4`);
  // The app's e1c1 (a position normal by now) → e1a1 for the engine, which stays in 960 mode for the whole game.
  assert.equal(toEngine(undefined, `position fen ${AG} moves g1f1 g8f8 e1c1`, talk),
    `setoption name UCI_Chess960 value true\nposition fen ${AG} moves g1f1 g8f8 e1a1`);
  assert.equal(fromEngine(undefined, 'bestmove e8a8 ponder f1g1', talk), 'bestmove e8c8 ponder f1g1');
  assert.equal(fromEngine(undefined, 'info depth 3 score cp 10 pv e8a8 f1g1 c8b8', talk), 'info depth 3 score cp 10 pv e8c8 f1g1 c8b8');
  assert.equal(fromEngine(undefined, 'bestmove (none)', talk), 'bestmove (none)');
  assert.equal(toEngine(undefined, 'go movetime 100', talk), 'go movetime 100');
  assert.equal(toEngine(undefined, `position fen ${START}`, talk), `setoption name UCI_Chess960 value false\nposition fen ${START}`);
  assert.equal(fromEngine(undefined, 'bestmove e1g1', talk), 'bestmove e1g1');
  // The other games are not touched.
  const xq: Talk = {};
  assert.equal(toEngine({ variant: 'xiangqi' }, `position fen ${AG}`, xq), `position fen ${AG}`);
});

type Msg<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;
function setup(...entries: NewEntry[]) {
  const reg = new Registry(tmp()), got: ServerMsg[] = [];
  for (const e of entries) reg.put(e);
  reg.update(d => ({ ...d, threads: Math.min(d.threads, 4) }));
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const all = <T extends ServerMsg['t']>(t: T) => got.filter((m): m is Msg<T> => m.t === t);
  const wait = <T extends ServerMsg['t']>(t: T, ok: (m: Msg<T>) => boolean = () => true) => until(() => all(t).find(ok), `messaggio ${t}`, 15000);
  const analyse = (job: number, o: Partial<Extract<ClientMsg, { t: 'analyse' }>>) =>
    s.receive({ t: 'analyse', job, fen: START, moves: [], engines: entries.map(e => e.id), multipv: 3, movetime: 200, ...o });
  return { s, all, wait, analyse };
}
/** Every move is legal and written as the app writes it. */
const canonical = (fen: string, pv: string[]) => { for (const u of pv) { const st = chess.play(fen, u); if (!st || st.uci !== u) return false; fen = st.fen; } return true; };

test('analysis, threat and game against the computer in a 960 position, with an engine as strict as Stockfish', async () => {
  const log = join(tmp(), 'l'), t = setup(fake('sf', 'Stockfish 19', '--log', log));
  // Black can castle both ways: the engine must see it written "king takes rook".
  const moves = ['g1f1', 'g8f8', 'e1c1'], after = moves.reduce((f, u) => chess.play(f, u)!.fen, AG);
  t.analyse(1, { fen: AG, moves });
  await t.wait('status', m => m.job === 1 && m.status === 'done');
  const snap = t.all('snap').filter(m => m.job === 1).at(-1)!;
  assert.ok(snap.snap.lines.length >= 2);
  for (const l of snap.snap.lines) assert.ok(canonical(after, l.pv), l.pv.join(' '));
  assert.ok(logOf(log).includes('setoption name UCI_Chess960 value true'));
  assert.ok(logOf(log).includes(`position fen ${AG} moves g1f1 g8f8 e1a1`));

  t.s.receive({ t: 'threat', job: 2, fen: chess960Start(0) });
  assert.ok((await t.wait('threat')).threat);
  t.s.receive({ t: 'play', job: 3, fen: RKR, moves: [], opponent: { kind: 'engine', id: 'sf' } });
  const a = await t.wait('played');
  assert.ok(a.move && canonical(RKR, [a.move]), String(a.move));
  t.s.close();
});
