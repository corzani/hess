import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINES, siblings } from '../core/catalog.ts';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry, type NewEntry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { chessBoard, gameDef, GAMES, rulesFor, TOP_GAMES, variantOf } from '../shared/games/index.ts';
import { checksLeft, LICHESS, lichessRules, pocketsOf, type LichessId } from '../shared/games/lichess.ts';
import type { ServerMsg } from '../shared/types.ts';
import { fake, logOf, tmp, until } from './support/util.ts';
import { join } from 'node:path';

/** The starting positions as the real Fairy-Stockfish writes them ("d" after "position startpos"). */
const FAIRY_START: Record<LichessId, string> = {
  crazyhouse: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[] w KQkq - 0 1',
  atomic: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  kingofthehill: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  '3check': 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 3+3 0 1',
  horde: 'rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1',
  racingkings: '8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1',
  antichess: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1',
};
/** Plays the moves (UCI) and gives the position after. */
const after = (id: LichessId, fen: string, ...moves: string[]) => moves.reduce((f, u) => { const s = rulesFor(id).play(f, u); assert.ok(s, `${u} in ${f}`); return s.fen; }, fen);

test('Lichess variants: child games of chess, with their card among the variants and the chess board', () => {
  assert.deepEqual(TOP_GAMES.map(g => g.id), ['chess', 'capablanca', 'makruk', 'xiangqi', 'shogi', 'draughts', 'flipello']);
  assert.deepEqual(gameDef('chess').variants!.map(v => v.game ?? v.id).slice(0, 2 + LICHESS.length), ['standard', '960', ...LICHESS]);
  for (const id of LICHESS) {
    const g = gameDef(id);
    assert.deepEqual([g.parent, g.maia, g.worth, chessBoard(id), variantOf(id)], ['chess', false, false, true, null], id);
    assert.equal(g.rules.start, FAIRY_START[id], `${id}: starting position like Fairy-Stockfish\'s`);
    assert.equal(g.rules.fen(FAIRY_START[id]), FAIRY_START[id]);
  }
  assert.ok(gameDef('crazyhouse').pockets && !gameDef('atomic').pockets);
  assert.ok(!chessBoard('xiangqi') && chessBoard('chess'));
});

test('crazyhouse: the captured piece goes in hand, is dropped back (P@d5), not on the first rank nor leaving the king in check', () => {
  const z = rulesFor('crazyhouse');
  const f = after('crazyhouse', z.start, 'e2e4', 'd7d5', 'e4d5');
  assert.deepEqual(pocketsOf(f), { white: { p: 1 }, black: {} });
  const d = z.play(after('crazyhouse', f, 'g8f6'), 'P@e6')!;
  assert.deepEqual([d.uci, d.san], ['P@e6', 'P@e6']);
  assert.deepEqual(pocketsOf(d.fen), { white: {}, black: {} });
  assert.equal(z.fromSan(after('crazyhouse', f, 'g8f6'), 'P@e6'), 'P@e6');
  assert.equal(z.play(after('crazyhouse', f, 'g8f6'), 'P@e8'), null, 'pawn on the eighth rank');
  assert.equal(z.play(after('crazyhouse', f, 'g8f6'), 'N@e6'), null, 'a knight it does not have');
  assert.deepEqual(z.squares('P@e6'), ['e6', 'e6']);
  // Check: it can also be blocked by dropping a piece in between.
  const check = '4k3/8/8/8/8/8/8/r3K3[N] w - - 0 1';
  assert.ok(z.isCheck(check)); assert.ok(z.play(check, 'N@d1')); assert.equal(z.play(check, 'N@h5'), null);
  assert.equal(z.ending('k7/8/8/8/8/8/8/K7[Q] w - - 0 1'), null, 'with the queen in hand there is no draw by material');
  assert.equal(z.ending('k7/8/8/8/8/8/8/K7[] w - - 0 1')?.why, 'INSUFFICIENT_MATERIAL_TO_WIN');
});

test('atomic, king of the hill, three-check: they end as on Lichess', () => {
  // Atomic: Nxd7 blows up d7, e8, ... and the black king.
  const at = 'rnbqkbnr/ppppp1pp/8/5p2/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 1';
  const boom = rulesFor('atomic').play(after('atomic', at, 'f3e5', 'a7a6'), 'e5d7')!;
  assert.deepEqual(rulesFor('atomic').ending(boom.fen), { winner: 'white', why: 'KING_BLOWN_UP' });
  // King of the hill: the king on e4 wins at once.
  const hill = rulesFor('kingofthehill').play('4k3/8/8/8/8/3K4/8/8 w - - 0 1', 'd3e4')!;
  assert.deepEqual(rulesFor('kingofthehill').ending(hill.fen), { winner: 'white', why: 'KING_IN_CENTRE' });
  // Three-check: the third check wins, and the position counts the checks left.
  const t = rulesFor('3check'), one = '4k3/8/8/8/8/8/8/R3K3 w - - 1+3 0 1';
  assert.deepEqual(checksLeft(one), { white: 1, black: 3 });
  const third = t.play(one, 'a1a8')!;
  assert.deepEqual(t.ending(third.fen), { winner: 'white', why: 'THIRD_CHECK' });
  assert.deepEqual(checksLeft(t.play(t.start, 'e2e4')!.fen), { white: 3, black: 3 });
});

test('horde, racing kings, antichess: rules and game end', () => {
  // Horde: Black wins when White has no pieces left.
  assert.deepEqual(rulesFor('horde').ending('4k3/8/8/8/8/8/8/8 w - - 0 1'), { winner: 'black', why: 'HORDE_DESTROYED' });
  assert.ok(rulesFor('horde').play(rulesFor('horde').start, 'f1f3') === null && rulesFor('horde').play(rulesFor('horde').start, 'a4a5'));
  // Racing kings: giving check is forbidden; whoever reaches the eighth rank wins.
  const r = rulesFor('racingkings');
  assert.equal(r.play(r.start, 'h2h3')?.san, 'Kh3');
  assert.equal(r.play('8/8/8/8/8/8/k7/6RK w - - 0 1', 'g1g2'), null, 'the rook on g2 would give check');
  assert.equal(r.ending('6K1/k7/8/8/8/8/8/8 b - - 0 1'), null, 'Black can still draw by getting there too');
  assert.deepEqual(r.ending(r.play('6K1/k7/8/8/8/8/8/8 b - - 0 1', 'a7a8')!.fen), { winner: null, why: 'BOTH_KINGS_ON_EIGHTH_RANK' });
  assert.deepEqual(r.ending('6K1/8/8/8/8/8/k7/8 b - - 0 1'), { winner: 'white', why: 'KING_ON_EIGHTH_RANK' });
  // Antichess: capturing is compulsory, promotion to king is allowed, whoever runs out of pieces wins.
  const a = rulesFor('antichess'), take = after('antichess', a.start, 'e2e4', 'd7d5');
  assert.equal(a.play(take, 'g1f3'), null); assert.ok(a.play(take, 'e4d5'));
  assert.deepEqual(a.promotions('8/P7/8/8/8/8/8/7k w - - 0 1', 'a7', 'a8'), ['q', 'n', 'r', 'b', 'k']);
  assert.equal(a.play('8/P7/8/8/8/8/8/7k w - - 0 1', 'a7a8k')?.san, 'a8=K');
  assert.deepEqual(a.ending('8/8/8/8/8/8/8/7k w - - 0 1'), { winner: 'white', why: 'GAVE_AWAY_ALL_PIECES' });
});

test('variants in PGN: Variant header, starting position, and the threat passes the turn without losing hand or checks', () => {
  const z = rulesFor('crazyhouse');
  const text = z.writeGame({ headers: new Map([['White', 'A']]), start: z.start, moves: [{ san: 'e4', children: [{ san: 'd5', children: [{ san: 'exd5', children: [] }] }] }] });
  assert.match(text, /\[Variant "Crazyhouse"\]/); assert.doesNotMatch(text, /FEN/);
  const [g] = z.readGames(text);
  assert.equal(g.start, z.start); assert.equal(g.moves[0].children[0].children[0].san, 'exd5');
  // A Lichess PGN, with pieces dropped back.
  const [h] = z.readGames('[Variant "Crazyhouse"]\n\n1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. P@b4 *');
  assert.equal(h.moves[0].children[0].children[0].children[0].children[0].children[0].children[0].san, 'P@b4');
  const t = rulesFor('3check');
  assert.match(t.writeGame({ headers: new Map(), start: '4k3/8/8/8/8/8/8/R3K3 w - - 1+3 0 1', moves: [] }), /\[Variant "Three-check"\][\s\S]*\[FEN "4k3\/8\/8\/8\/8\/8\/8\/R3K3 w - - 1\+3 0 1"\]/);
  assert.equal(t.passTurn('4k3/8/8/8/8/8/8/R3K3 w - - 1+3 0 1'), '4k3/8/8/8/8/8/8/R3K3 b - - 1+3 0 1');
  assert.equal(z.passTurn('4k3/8/8/8/4P3/8/8/4K3[Nq] b - e3 0 1'), '4k3/8/8/8/4P3/8/8/4K3[Nq] w - - 0 1');
});

test('engines: Fairy-Stockfish serves every variant with the same file, and only it gets their positions', async () => {
  const fairy = ENGINES.find(e => e.id === 'fairy')!;
  for (const v of LICHESS) {
    const c = ENGINES.find(e => e.id === `fairy-${v}`)!;
    assert.deepEqual([c.game, c.dialect, c.same], [v, { variant: v }, 'fairy']);
  }
  assert.ok(siblings(fairy).length >= 9);

  const log = join(tmp(), 'l'), sl = join(tmp(), 's'), reg = new Registry(tmp()), got: ServerMsg[] = [];
  const fz: NewEntry = { ...fake('fz', 'Fairy-Stockfish 14', '--variants', '--log', log), game: 'crazyhouse', dialect: { variant: 'crazyhouse' } };
  for (const e of [fz, fake('sf', 'Stockfish 19', '--log', sl)]) reg.put(e);
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const z = rulesFor('crazyhouse'), moves = ['e2e4', 'd7d5', 'e4d5', 'g8f6', 'P@e6'], end = after('crazyhouse', z.start, ...moves);
  s.receive({ t: 'analyse', job: 1, fen: z.start, moves, engines: ['fz', 'sf'], multipv: 2, movetime: 200, game: 'crazyhouse' });
  await until(() => got.find(m => m.t === 'status' && m.job === 1 && m.status === 'done'), 'analysis', 15000);
  const snap = got.filter((m): m is Extract<ServerMsg, { t: 'snap' }> => m.t === 'snap' && m.job === 1).at(-1)!;
  assert.equal(snap.engine, 'fz');
  for (const l of snap.snap.lines) assert.ok(z.play(end, l.pv[0]), l.pv.join(' '));
  assert.ok(logOf(log).includes('setoption name UCI_Variant value crazyhouse'));
  assert.ok(logOf(log).includes(`position fen ${z.start} moves ${moves.join(' ')}`));
  assert.ok(!logOf(sl).some(l => l.startsWith('position')), 'Stockfish gets no crazyhouse positions');
  s.receive({ t: 'threat', job: 2, fen: end, game: 'crazyhouse' });
  await until(() => got.find(m => m.t === 'threat'), 'threat', 15000);
  s.receive({ t: 'play', job: 3, fen: z.start, moves, opponent: { kind: 'engine', id: 'fz' }, game: 'crazyhouse' });
  const p = await until(() => got.find((m): m is Extract<ServerMsg, { t: 'played' }> => m.t === 'played'), 'move', 15000);
  assert.ok(p.move && z.play(end, p.move), String(p.move));
  s.close();
});

test('Lichess variants: threefold repetition and the 50-move rule end the game as a draw; the pieces in hand count', () => {
  const zh = lichessRules('crazyhouse'), dance = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  const line = (r: typeof zh, start: string, moves: string[]) => moves.reduce<string[]>((fens, u) => { const s = r.play(fens.at(-1)!, u); assert.ok(s, u); return [...fens, s.fen]; }, [start]);
  assert.equal(zh.outcome(line(zh, zh.start, dance), dance), null, 'twice is not enough');
  assert.deepEqual(zh.outcome(line(zh, zh.start, [...dance, ...dance]), [...dance, ...dance]), { winner: null, why: 'THREEFOLD_REPETITION' });
  // Same squares but a different hand: not the same position.
  const withPawn = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[P] w KQkq - 0 1', fens = line(zh, withPawn, [...dance, ...dance]);
  assert.equal(zh.outcome([zh.start, zh.start, ...fens.slice(-1)], []), null, 'a pawn in hand makes it another position');
  const koth = lichessRules('kingofthehill');
  const fifty = line(koth, '4k3/8/8/8/8/8/8/R3K3 w - - 99 80', ['a1a2']);
  assert.deepEqual(koth.outcome(fifty, ['a1a2']), { winner: null, why: 'N50_MOVES_WITHOUT_CAPTURES_OR' });
  assert.equal(koth.outcome(line(koth, '4k3/8/8/8/8/8/8/R3K3 w - - 40 80', ['a1a2']), ['a1a2']), null);
});
