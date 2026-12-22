import test from 'node:test';
import assert from 'node:assert/strict';
import { explain } from '../src/lib/explain.ts';

test('why a move is wrong, in words: the moved piece lost, a mate allowed, a fork, a piece left without defence', () => {
  const e4e5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  assert.deepEqual(explain(e4e5, 'f1a6', ['b7a6', 'g1f3', 'g8f6']), ['On a6 the bishop can be taken and is lost: bxa6.']);
  assert.deepEqual(explain('rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', 'g2g4', ['d8h4']), ['It allows mate in 1: Qh4#.']);
  assert.deepEqual(explain('4k3/8/8/4n3/8/8/8/4K2Q w - - 0 1', 'h1h4', ['e5f3', 'e1e2', 'f3h4']),
    ['After Nf3+ the knight attacks the king (e1) and the queen (h4) at once: Nf3+ Ke2 Nxh4.']);
  assert.deepEqual(explain('3rk3/8/8/3B4/8/2N5/8/4K3 w - - 0 1', 'c3b5', ['d8d5']), ['Moving the knight leaves the bishop on d5 without defence: Rxd5.']);
});

test('why a move is wrong: a pawn that promotes, pawns lost, and what the better move would have won', () => {
  assert.deepEqual(explain('k7/8/8/8/8/8/p7/R3K3 w - - 0 1', 'a1b1', ['a2a1q']), ['It lets the opponent promote a pawn: a1=Q.']);
  assert.deepEqual(explain('4k3/8/8/3p4/2p1p3/8/8/3QK3 w - - 0 1', 'd1d4', ['c4c3', 'd4d5', 'e4e3', 'd5d3']), [], 'a queen roaming but nothing lost: nothing to say');
  assert.deepEqual(explain('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', 'e1e2', [], ['d1d5', 'e8e7']), ['Rxd5 won the queen.']);
  assert.deepEqual(explain('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1', 'e1e2', [], ['a1a8']), ['Ra8# mated in 1.']);
  // The pieces in words and the moves as the app writes them.
  assert.deepEqual(explain('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', 'e1e2', [], ['d1d5'], san => san.replace('R', '♖')), ['♖xd5 won the queen.']);
  // A recapture closes the exchange: losing a knight for a knight is not a loss.
  assert.deepEqual(explain('4k3/8/2n5/3p4/8/2N5/8/4K3 w - - 0 1', 'c3d5', ['c6b4', 'd5c7']), []);
});

test('why a move is wrong: nothing for broken input, and the line stops at the first illegal move', () => {
  assert.deepEqual(explain('not a fen', 'e2e4', ['e7e5']), []);
  assert.deepEqual(explain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2e5', []), []);
  assert.deepEqual(explain('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'f1a6', ['b7a6', 'zzzz', 'g8f6']), ['On a6 the bishop can be taken and is lost: bxa6.']);
});
