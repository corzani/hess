import test from 'node:test';
import assert from 'node:assert/strict';
import { chess, posOf } from '../shared/games/chess.ts';
import { addMove, mainline, moveNo, newTree, pathTo, sanOf, treeFromRecord, walkPv, writeTree } from '../src/lib/tree.ts';

const fig = chess.show, readPgn = chess.readGames, toPgn = writeTree;
const treeFromPgn = (g: ReturnType<typeof readPgn>[number]) => treeFromRecord(chess, g);
import { START } from './support/util.ts';

test('moves: illegal ones refused, duplicates found again, a second move = a variation', () => {
  const { root } = newTree(chess);
  for (const bad of ['e2e5', 'pippo', '', 'e7e5']) assert.equal(addMove(chess, root, bad), null, bad);
  const e4 = addMove(chess, root, 'e2e4')!;
  assert.equal(addMove(chess, root, 'e2e4'), e4);
  addMove(chess, root, 'd2d4');
  assert.deepEqual(root.children.map(c => c.san), ['e4', 'd4']);
  assert.deepEqual(pathTo(e4).map(n => n.uci), ['', 'e2e4']); assert.equal(mainline(root).at(-1), e4);
});
test('promotion, en passant and long castling', () => {
  const p = newTree(chess, '7k/P7/8/8/8/8/8/K7 w - - 0 1').root;
  assert.equal(addMove(chess, p, 'a7a8q')!.san, 'a8=Q+'); assert.equal(addMove(chess, p, 'a7a8n')!.san, 'a8=N');
  assert.equal(addMove(chess, newTree(chess, '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1').root, 'e5d6')!.san, 'exd6');
  assert.equal(addMove(chess, newTree(chess, 'r3k3/8/8/8/8/8/8/4K3 b q - 0 1').root, 'e8c8')!.san, 'O-O-O');
});
test('move numbers, also when starting with Black mid-game', () => {
  assert.deepEqual([moveNo(1), moveNo(2), moveNo(2, true), moveNo(3)], ['1.', '', '1…', '2.']);
  const t = newTree(chess, '4k3/8/8/8/8/8/4P3/4K3 b - - 0 12'); assert.equal(t.root.ply, 23);
  assert.equal(moveNo(addMove(chess, t.root, 'e8d8')!.ply, true), '12…');
});
test('the engine line stops at the first move that does not stand', () => {
  assert.deepEqual(walkPv(chess, START, 0, ['e2e4', 'e7e5', 'e4e5', 'g1f3']).map(s => s.san), ['e4', 'e5']);
  assert.equal(walkPv(chess, START, 0, ['e2e4', 'e7e5'], 1).length, 1);
  assert.equal(sanOf(chess, START, 'a1a8'), 'a1a8'); assert.equal(sanOf(chess, START, 'g1f3'), 'Nf3');
});
test('figurines: only the pieces, not the squares nor castling', () => {
  assert.deepEqual(['Nbd7', 'bxc3', 'O-O', 'e8=Q#'].map(fig), ['♘bd7', 'bxc3', 'O-O', 'e8=♕#']);
});
test('PGN: comments, nested variations, headers and starting position survive the round trip', () => {
  const text = '[White "Anna"]\n[Black "Bo"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n[SetUp "1"]\n\n1. e4 {bella} Kd7 (1... Kf7 2. e5 (2. Kd2 Ke6)) 2. Kd2 $1 *';
  const once = toPgn(treeFromPgn(readPgn(text)[0])), twice = toPgn(treeFromPgn(readPgn(once)[0]));
  assert.equal(once, twice); assert.match(once, /White "Anna"/); assert.match(once, /FEN "4k3/); assert.match(once, /\( 2\. Kd2 Ke6 \)/);
});
test('PGN with an impossible move: the good part is kept', () => {
  assert.deepEqual(mainline(treeFromPgn(readPgn('1. e4 e5 2. Ke3 Nc6 *')[0]).root).map(n => n.san), ['', 'e4', 'e5']);
});
test('several games in a file, and text that is not a PGN', () => {
  assert.equal(readPgn('[White "A"]\n\n1. e4 *\n\n[White "B"]\n\n1. d4 *').length, 2);
  for (const t of ['', 'hello how are you', '<html>']) assert.equal(readPgn(t).length, 0, t);
});
test('impossible positions refused', () => {
  for (const f of ['8/8/8/8/8/8/8/8 w - - 0 1', '4k3/8/8/8/8/8/8/4K2r b - - 0 1', 'x w - - 0 1']) assert.throws(() => posOf(f), f);
});
