import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFfish } from '../host/node/ffish.ts';
import { ffishReady } from '../shared/games/ffish.ts';
import { gameDef, rulesFor } from '../shared/games/index.ts';
import { parseRawPgn } from '../shared/games/pgn.ts';
import { XIANGQI_START as S, xiangqi as x } from '../shared/games/xiangqi.ts';
import { layoutArrows } from '../src/lib/arrows.ts';
import { addMove, mainline, newTree, treeFromRecord, writeTree } from '../src/lib/tree.ts';
import { outcome } from '../src/lib/play.ts';

test.before(() => loadFfish());

test('xiangqi is available, with Red and Black and a 9×10 board', () => {
  assert.ok(ffishReady());
  assert.equal(rulesFor('xiangqi'), x);
  assert.deepEqual(gameDef('xiangqi').size, { files: 9, ranks: 10 });
  assert.deepEqual(gameDef('xiangqi').sides, { white: 'RED', black: 'BLACK' });
});

test('positions: recognised, completed, and wrong ones refused', () => {
  assert.ok(x.isFen(S)); assert.ok(!x.isFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 'not the chess one');
  assert.equal(x.fen('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w'), S);
  for (const bad of ['rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/RNBAKABNR w - - 0 1', '8/8/8/8/8/8/8/8 w - - 0 1', 'xyz w'])
    assert.throws(() => x.fen(bad), bad);
  assert.equal(x.turn(S), 'white'); assert.equal(x.ply(S), 0);
  assert.equal(x.ply('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR b - - 1 1'), 1);
});

test('moves: legal, illegal, tenth rank, notation and squares', () => {
  assert.deepEqual(x.play(S, 'h3e3'), { uci: 'h3e3', san: 'Che3', fen: 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR b - - 1 1' });
  for (const bad of ['h3h11', 'a1a5', 'e1e3', 'junk', '']) assert.equal(x.play(S, bad), null, bad);
  const after = x.play(S, 'h3e3')!.fen;
  assert.equal(x.play(after, 'h10g8')!.san, 'Hg8', 'black horse from the tenth rank');
  assert.deepEqual(x.dests(S).get('b1')!.sort(), ['a3', 'c3']);
  assert.deepEqual(x.dests(after).get('b10')!.sort(), ['a8', 'c8']);
  assert.deepEqual(x.squares('h10g8'), ['h10', 'g8']); assert.equal(x.squares('h0g8'), null);
  assert.deepEqual(x.promotions(S, 'a4', 'a5'), []);
  // Fairy-Stockfish SAN and the WXF of books.
  assert.equal(x.fromSan(S, 'Che3'), 'h3e3'); assert.equal(x.fromSan(S, 'C2=5'), 'h3e3'); assert.equal(x.fromSan(S, 'Hc3'), 'b1c3'); assert.equal(x.fromSan(S, 'Qd4'), null);
  assert.equal(x.passTurn(S).split(' ')[1], 'b');
});

test('kings cannot face each other, and whoever cannot move loses', () => {
  assert.deepEqual(x.dests('4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1').get('e1')!.sort(), ['d1', 'f1'], 'e2 would put the kings face to face');
  const mate = '3k5/4R4/3R5/9/9/9/9/9/9/4K4 b - - 0 1';
  assert.ok(x.isCheck(mate)); assert.deepEqual(x.ending(mate), { winner: 'white', why: 'CHECKMATE' });
  // Black with no moves and not in check: in xiangqi that is a loss.
  const stuck = '3k5/8R/9/9/9/9/9/4R4/9/5K3 b - - 0 1';
  assert.ok(!x.isCheck(stuck));
  assert.deepEqual(x.ending(stuck), { winner: 'white', why: 'NO_LEGAL_MOVE_SIDE_TO_MOVE' });
  assert.equal(x.ending(S), null);
  assert.deepEqual(x.ending('4k4/9/9/9/9/9/9/9/9/3K5 w - - 0 1'), { winner: null, why: 'INSUFFICIENT_MATERIAL_TO_MATE' });
});

test('repetition: the same position three times is a draw', () => {
  let n = newTree(x).root;
  const dance = ['h1g3', 'h10g8', 'g3h1', 'g8h10'];
  for (const u of dance) n = addMove(x, n, u)!;
  const path = () => { const out = []; for (let c: typeof n | null = n; c; c = c.parent) out.unshift(c); return out; };
  assert.equal(outcome(x, path()), null);
  for (const u of dance) n = addMove(x, n, u)!;
  assert.deepEqual(outcome(x, path()), { score: '1/2-1/2', why: 'THREEFOLD_REPETITION' });
});

test('xiangqi PGN: variations, comments, mixed notations, and a round trip', () => {
  const text = '[Event "Test"]\n[Variant "xiangqi"]\n\n1. C2=5 {central} Hg8 (1... Che8 2. Hc3) 2. Hc3 $1 ; end of line\n Hc8 1-0';
  const [g] = x.readGames(text);
  assert.equal(g.headers.get('Event'), 'Test'); assert.equal(g.start, S);
  const t = treeFromRecord(x, g);
  assert.deepEqual(mainline(t.root).map(n => n.uci), ['', 'h3e3', 'h10g8', 'b1c3', 'b10c8']);
  assert.deepEqual(t.root.children[0].children.map(c => c.san), ['Hg8', 'Che8']);
  const out = writeTree(t);
  assert.match(out, /\[Variant "xiangqi"\]/); assert.match(out, /1\. Che3 Hg8 \( 1\.\.\. Che8 2\. Hc3 \) 2\. Hc3 Hc8/);
  assert.equal(writeTree(treeFromRecord(x, x.readGames(out)[0])), out, 'reads back the same');
  const from = x.readGames(`[FEN "4k4/9/9/9/9/9/9/9/4R4/3K5 w - - 0 1"]\n\n1. Re3 *`)[0];
  assert.match(writeTree(treeFromRecord(x, from)), /\[FEN "4k4\/9\/9\/9\/9\/9\/9\/9\/4R4\/3K5 w - - 0 1"\]/);
  assert.equal(x.readGames('[FEN "broken"]\n\n1. Che3 *')[0].start, null);
  assert.equal(x.readGames('hello how are you').length, 1, 'random words: a game from which no move gets in');
  assert.deepEqual(mainline(treeFromRecord(x, x.readGames('hello how are you')[0]).root).length, 1);
});

test('generic PGN reader: several games, nested variations, comments over several lines', () => {
  const games = parseRawPgn('[White "A"]\n\n1. a b (1... c (1... d e) 2. f) 2. g {a comment\non two lines} h *\n\n[White "B"]\n\n1. z *');
  assert.equal(games.length, 2);
  const [a] = games;
  assert.deepEqual(a.moves.map(m => m.san), ['a']);
  assert.deepEqual(a.moves[0].children.map(m => m.san), ['b', 'c', 'd']);
  assert.deepEqual(a.moves[0].children[1].children.map(m => m.san), ['f']);
  assert.deepEqual(a.moves[0].children[2].children.map(m => m.san), ['e']);
  assert.deepEqual(a.moves[0].children[0].children.map(m => m.san), ['g']);
  assert.deepEqual(a.moves[0].children[0].children[0].children.map(m => m.san), ['h']);
  assert.equal(games[1].headers.get('White'), 'B');
  assert.deepEqual(parseRawPgn(''), []);
});

test('arrows on a 9×10 board: the tenth rank is at the top', () => {
  const [a] = layoutArrows([{ uci: 'a10a9', color: 1, width: .2 }], false, 9, 10);
  assert.ok(a.points.every(p => p[1] >= 0 && p[1] <= 2), 'near the top edge');
  const [b] = layoutArrows([{ uci: 'a10a9', color: 1, width: .2 }], true, 9, 10);
  assert.ok(b.points.every(p => p[1] >= 8 && p[0] >= 8), 'flipped: bottom right');
});
