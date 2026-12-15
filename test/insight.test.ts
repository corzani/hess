import test from 'node:test';
import assert from 'node:assert/strict';
import { insights, judgeGame } from '../src/lib/insight.ts';
import { addMove, newTree, treeFromRecord, mainline, writeTree } from '../src/lib/tree.ts';
import { chess } from '../shared/games/chess.ts';
import type { ReviewPoint, Snapshot } from '../shared/types.ts';

// Morphy 1858, dopo 15.Axd7+: Stockfish 19 multi-thread dichiara Cxd7 −5 e non vede il matto in 2.
const FEN = '4kb1r/p2B1ppp/4qn2/4p1B1/4P3/1Q6/PPP2PPP/2KR4 b k - 0 15';
const snap: Snapshot = {
  lines: [{ mp: 1, depth: 13, seldepth: 48, score: { cp: 507 }, pv: ['f6d7', 'b3b7'], pvDepth: 13 }],
  history: [{ t: 100, depth: 27, score: { cp: 1111 }, move: 'e6d7' }, { t: 3000, depth: 13, score: { cp: 507 }, move: 'f6d7' }],
  nodes: 1, nps: 1, hashfull: 0, tbhits: 0, time: 3000, bestmove: 'f6d7',
};
test('la controprova smaschera la mossa che prende matto', () => {
  const t = insights(chess, FEN, snap, [], { score: { mate: 2 }, reply: ['b3b8', 'd7b8', 'd1d8'] }).map(i => i.text);
  assert.match(t[0], /Controprova fallita: ♘xd7 perde per ♕b8\+ \(matto in 2\)/);
  assert.match(t[1], /a 27 preferiva ♕xd7/);
  const due = { ...snap, lines: [...snap.lines, { ...snap.lines[0], mp: 2, score: { cp: 986 }, pv: ['e6d7'] }] };
  const u = insights(chess, FEN, due, [], { score: { mate: 2 }, reply: ['b3b8'] });
  assert.ok(!u.some(i => i.text.includes('preferibile') || i.text.includes('Mossa unica')));
});
test('se la mossa regge non si dice nulla', () => {
  assert.ok(!insights(chess, FEN, snap, [], { score: { cp: 520 }, reply: ['b3b7'] }).some(i => i.text.includes('Controprova')));
});
test('revisione: giocare la prima scelta non è mai una svista per colpa del motore', () => {
  const pts = new Map<number, ReviewPoint>([
    [0, { ply: 0, score: { cp: 1100 }, best: 'b5d7', pv: [], second: { move: 'g5f6', score: { cp: 900 } } }],
    [1, { ply: 1, score: { cp: 326 }, best: 'f6d7', pv: [], second: { move: 'e6d7', score: { cp: 1050 } } }],
    [2, { ply: 2, score: { mate: 2 }, best: 'b3b8', pv: [] }],
  ]);
  const r = judgeGame(pts, [{ id: 1, uci: '' }, { id: 2, uci: 'b5d7' }, { id: 3, uci: 'f6d7' }], 28);
  assert.deepEqual(r.moves.map(m => m.glyph), [undefined, undefined]);
  assert.equal(r.moves[1].best, 'e6d7');
});
test('una svista vera resta una svista', () => {
  const pts = new Map<number, ReviewPoint>([
    [0, { ply: 0, score: { cp: 20 }, best: 'e2e4', pv: [] }], [1, { ply: 1, score: { cp: -600 }, best: 'e7e5', pv: [] }],
  ]);
  assert.equal(judgeGame(pts, [{ id: 1, uci: '' }, { id: 2, uci: 'g2g4' }], 0).moves[0].glyph, '??');
});
test('albero: arrocco in UCI standard, varianti, andata e ritorno PGN', () => {
  const pgn = '1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O *';
  const t = treeFromRecord(chess, chess.readGames(pgn)[0]);
  assert.equal(mainline(t.root).at(-1)!.uci, 'e1g1');
  assert.equal(addMove(chess, mainline(t.root).at(-2)!, 'e1h1')!.uci, 'e1g1');
  assert.ok(writeTree(t).includes('( 1... c5 2. Nf3 )'));
  assert.equal(chess.show('Nbxd2+'), '♘bxd2+');
  assert.equal(newTree(chess).root.ply, 0);
});
