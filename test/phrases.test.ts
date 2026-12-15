import test from 'node:test';
import assert from 'node:assert/strict';
import { insights, judge, judgeGame, refuted } from '../src/lib/insight.ts';
import { winPct, winPctFor, fmtScore } from '../shared/score.ts';
import type { HistoryPoint, Line, ReviewPoint, Score, Snapshot } from '../shared/types.ts';
import { START } from './support/util.ts';
import { chess } from '../shared/games/chess.ts';

const BLACK = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const line = (mp: number, move: string, score: Score, o: Partial<Line> = {}): Line => ({ mp, depth: 20, seldepth: 30, score, pv: [move], pvDepth: 20, ...o });
const snap = (lines: Line[], o: Partial<Snapshot> = {}): Snapshot => ({ lines, history: [], nodes: 1, nps: 1, hashfull: 0, tbhits: 0, time: 1000, ...o });
const say = (fen: string, s: Snapshot | undefined, everyone: Parameters<typeof insights>[3] = []) => insights(chess, fen, s, everyone).map(i => i.text);
const pts = (...p: [number, string][]): HistoryPoint[] => p.map(([t, move], i) => ({ t, move, depth: i + 1, score: { cp: 0 } }));

test('senza dati non si inventa nulla', () => { assert.deepEqual(say(START, undefined), []); assert.deepEqual(say(START, snap([])), []); });
test('mossa unica, equivalenti, preferibile: secondo i punti persi da chi muove', () => {
  assert.deepEqual(say(START, snap([line(1, 'e2e4', { cp: 200 }), line(2, 'd2d4', { cp: 0 })])), ['Mossa unica: e4. Con d4 perdi 18 punti.']);
  assert.deepEqual(say(START, snap([line(1, 'e2e4', { cp: 20 }), line(2, 'd2d4', { cp: 18 }), line(3, 'g1f3', { cp: 15 })])), ['3 mosse quasi equivalenti: e4, d4, ♘f3.']);
  assert.deepEqual(say(START, snap([line(1, 'e2e4', { cp: 60 }), line(2, 'd2d4', { cp: 0 })])), ['e4 è preferibile, di 6 punti su d4.']);
  // Per il nero il meglio è il punteggio più basso.
  assert.deepEqual(say(BLACK, snap([line(1, 'e7e5', { cp: -200 }), line(2, 'd7d5', { cp: 0 })])), ['Mossa unica: e5. Con d5 perdi 18 punti.']);
});
test('matti: dato o subìto, per entrambi i colori', () => {
  assert.match(say(START, snap([line(1, 'e2e4', { mate: 3 })]))[0], /dà matto in 3/);
  assert.match(say(START, snap([line(1, 'e2e4', { mate: -2 })]))[0], /Matto subìto in 2/);
  assert.match(say(BLACK, snap([line(1, 'e7e5', { mate: -3 })]))[0], /dà matto in 3/);
});
test('ripensamenti: in corso, all\'ultimo, indeciso', () => {
  const probe = { move: 'd2d4', bound: 'lower' as const, score: { cp: 40 }, depth: 21 };
  assert.match(say(START, snap([line(1, 'e2e4', { cp: 20 }, { probe })]))[0], /cambiare idea: d4/);
  assert.match(say(START, snap([line(1, 'e2e4', { cp: 20 }, { probe: { ...probe, move: 'e2e4', bound: 'upper' } })]))[0], /peggiorando a profondità 21/);
  assert.match(say(BLACK, snap([line(1, 'e7e5', { cp: 20 }, { probe: { ...probe, move: 'e7e5', bound: 'upper' } })]))[0], /migliorando/);
  assert.match(say(START, snap([line(1, 'e2e4', { cp: 20 })], { bestmove: 'd2d4' }))[0], /Ha scelto d4 all'ultimo/);
  const s = snap([line(1, 'e2e4', { cp: 20 })], { history: pts([400, 'e2e4'], [500, 'd2d4'], [600, 'e2e4'], [700, 'd2d4']) });
  assert.ok(say(START, s).some(t => t.includes('cambiato mossa 3 volte')));
  assert.ok(!say(START, { ...s, history: pts([1, 'e2e4'], [2, 'd2d4'], [3, 'e2e4'], [4, 'd2d4']) }).some(t => t.includes('Indeciso')), 'i primi istanti non contano');
});
test('accordo, dissenso, e Maia che non conta come dissenso', () => {
  const top = snap([line(1, 'e2e4', { cp: 20 })]), d4 = snap([line(1, 'd2d4', { cp: 20 })]);
  assert.deepEqual(say(START, top, [{ name: 'B', snap: top }]), ['Tutti i motori concordano su e4.']);
  assert.deepEqual(say(START, top, [{ name: 'B', snap: d4 }]), ['B preferisce d4.']);
  assert.deepEqual(say(START, top, [{ name: 'Maia', snap: d4, human: true }]), ['Maia giocherebbe d4.']);
  assert.deepEqual(say(START, top, [{ name: 'Maia', snap: top, human: true }]), ['Maia la troverebbe.']);
});
test('giudizi: soglie 5, 10, 15 e mai perdite negative', () => {
  const cpFor = (w: number) => ({ cp: -Math.log(100 / w - 1) / 0.00368208 });
  for (const [loss, g] of [[4.9, undefined], [5.1, '?!'], [9.9, '?!'], [10.1, '?'], [14.9, '?'], [15.1, '??']] as const) {
    assert.equal(judge({ cp: 0 }, cpFor(50 - loss), true).glyph, g, `bianco −${loss}`);
    assert.equal(judge({ cp: 0 }, cpFor(50 + loss), false).glyph, g, `nero −${loss}`);
  }
  assert.equal(judge({ cp: 0 }, { cp: 300 }, true).loss, 0);
  assert.ok(refuted({ cp: 300 }, { cp: 0 }, true)); assert.ok(!refuted({ cp: 300 }, { cp: 290 }, true)); assert.ok(refuted({ cp: -300 }, { cp: 0 }, false));
});
test('revisione ancora a metà: si giudica solo ciò che si conosce', () => {
  const p = new Map<number, ReviewPoint>([[0, { ply: 0, score: { cp: 0 }, best: 'e2e4', pv: [] }], [1, { ply: 1, score: { cp: 0 }, best: 'e7e5', pv: [] }]]);
  const l = ['', 'e2e4', 'e7e5', 'g1f3'].map((uci, id) => ({ id, uci }));
  assert.deepEqual(judgeGame(p, l, 0).moves.map(m => m.ply), [1]);
  assert.deepEqual(judgeGame(new Map(), l, 0).moves, []);
});
test('punteggi: simmetria, monotonia, formato', () => {
  let prev = -1;
  for (let cp = -2000; cp <= 2000; cp += 50) {
    const w = winPct({ cp }); assert.ok(w > prev && w > 0 && w < 100); prev = w;
    assert.ok(Math.abs(w + winPct({ cp: -cp }) - 100) < 1e-9); assert.ok(Math.abs(winPctFor({ cp }, false) - (100 - w)) < 1e-9);
  }
  assert.deepEqual([0, 0.4, -123, 1234, -12345, 100].map(cp => fmtScore({ cp })), ['0.00', '0.00', '−1.23', '+12.3', '−123', '+1.00']);
});
