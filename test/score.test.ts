import test from 'node:test';
import assert from 'node:assert/strict';
import { fromForecast, scoreOfPct, shortName, showScore, winPct } from '../shared/score.ts';
import type { Snapshot } from '../shared/types.ts';

test('from percentage to score and back', () => { for (const p of [1, 20, 50, 58, 99]) assert.ok(Math.abs(winPct(scoreOfPct(p)) - p) < .1); for (const p of [0, 100]) assert.ok('cp' in scoreOfPct(p)); });
test('Maia: its prediction counts, not the off-scale pawns; without a prediction nothing is made up', () => {
  const snap: Snapshot = { lines: [{ mp: 1, depth: 1, seldepth: 1, score: { cp: 425 }, wdl: [560, 40, 400], pv: ['g8f6'], pvDepth: 1 }], history: [{ t: 1, depth: 1, score: { cp: 425 }, move: 'g8f6' }], nodes: 1, nps: 0, hashfull: 0, tbhits: 0, time: 1 };
  const r = fromForecast(snap); assert.equal(showScore(r.lines[0].score, true), '58%'); assert.deepEqual(r.history[0].score, r.lines[0].score); assert.deepEqual(snap.lines[0].score, { cp: 425 });
  const { wdl: _, ...noWdl } = snap.lines[0]; const bare = { ...snap, lines: [noWdl] }; assert.deepEqual(fromForecast(bare).lines[0].score, { cp: 425 });
});
test('names: short until they get confused', () => {
  const e = (id: string, name: string, human = false) => ({ id, name, human }), sf = e('a', 'Stockfish 19'), old = e('b', 'Stockfish 18'), m = e('c', 'Maia 1500', true);
  assert.deepEqual([shortName(sf, [sf, m]), shortName(sf, [sf, old]), shortName(m, [sf, m])], ['Stockfish', 'Stockfish 19', 'Maia 1500']);
});
