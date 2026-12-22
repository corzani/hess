import test from 'node:test';
import assert from 'node:assert/strict';
import { hintView } from '../src/lib/hint.ts';
import { chess } from '../shared/games/chess.ts';
import { loadFfish } from '../host/node/ffish.ts';
import { rulesFor } from '../shared/games/index.ts';
import { XIANGQI_START } from '../shared/games/xiangqi.ts';

const view = (fen: string, pv: string[], score: { cp: number } | { mate: number }, level: 1 | 2 | 3) => hintView(chess, true, fen, pv, score, level, u => u.toUpperCase());

test('hints, one step at a time: the idea, then the piece marked on the board, then the move with its arrow', () => {
  const mate = '6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1';
  assert.deepEqual(view(mate, ['a1a8'], { mate: 1 }, 1), { lines: ['There is a mate in 1: look for checks.'] });
  assert.deepEqual(view(mate, ['a1a8'], { mate: 1 }, 2), { lines: ['There is a mate in 1: look for checks.', 'Move the rook: it is marked on the board.'], mark: 'a1' });
  assert.deepEqual(view(mate, ['a1a8'], { mate: 1 }, 3), { lines: ['There is a mate in 1: look for checks.', 'Move the rook: it is marked on the board.', 'The engine plays A1A8.'], arrow: 'a1a8' });
  // Black to move: the score is White's, so a mate for Black is negative.
  assert.equal(view('r3k3/8/8/8/8/8/5PPP/6K1 b - - 0 1', ['a8a1'], { mate: -1 }, 1).lines[0], 'There is a mate in 1: look for checks.');
});

test('hints: material to win, a lost position, a check to get out of, a quiet move', () => {
  assert.equal(view('4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1', ['d1d5', 'e8e7'], { cp: 900 }, 1).lines[0], 'You can win material: look at what is undefended and at captures.');
  assert.equal(view('4k3/8/8/8/8/8/3q4/4K3 w - - 0 1', ['e1f1'], { mate: -3 }, 1).lines[0], 'The position is very hard: look for the move that resists longest.');
  assert.equal(view('4k3/8/8/8/8/8/8/r3K3 w - - 0 1', ['e1e2'], { cp: -500 }, 1).lines[0], 'You are in check: look at every way out.');
  assert.equal(view(chess.start, ['e2e4', 'e7e5'], { cp: 30 }, 2).lines.join(' '), 'No quick win here: improve a piece that is doing little, or take care of your king. Move the pawn: it is marked on the board.');
  assert.deepEqual(view(chess.start, [], { cp: 0 }, 3), { lines: [] }, 'no line, nothing to say');
});

test('hints in the other games: the piece without a name, and drops onto the marked square', async () => {
  await loadFfish();
  const xq = rulesFor('xiangqi'), v = hintView(xq, false, XIANGQI_START, ['h3h10'], { cp: 300 }, 3, u => u);
  assert.deepEqual(v.lines.slice(1), ['Move the piece marked on the board.', 'The engine plays h3h10.']);
  const sh = rulesFor('shogi'), drop = hintView(sh, false, sh.start, ['P@e5'], { cp: 0 }, 2, u => u);
  assert.deepEqual(drop.lines.slice(1), ['Drop a piece from your hand onto the marked square.']);
  assert.equal(drop.mark, 'e5');
});
