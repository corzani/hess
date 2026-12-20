import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { AuxEngine } from '../core/auxengine.ts';
import { START } from './support/util.ts';
import { posOf } from '../shared/games/chess.ts';
import { explain, vital, worths } from '../src/lib/worth.ts';
const bin = new URL('../engines/stockfish-19', import.meta.url).pathname;
const ITALIAN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 1 5';
const around = (v: number) => Object.fromEntries(['a3', 'a4', 'a5', 'b4', 'b5', 'b6', 'd5'].map((q, i) => [q, v + (i - 3) / 10]));
const why = (fen: string, sq: string, v = 3, there: Record<string, number> = {}, opening?: number, compared = true) => {
  const p = posOf(fen), w = worths(p, { values: { [sq]: v }, there: { [sq]: there }, opening: {}, best: '', without: {}, compared: true })[0];
  return { ...explain(p, w, { opening: opening === undefined ? {} : { [w.role]: opening }, best: '', without: {}, compared }), tone: w.tone };
};

test('the written parts add up exactly to the written value, whatever the decimals', () => {
  for (let i = 0; i < 300; i++) {
    const r = why(ITALIAN, 'd8', 5 + i * .0373, i % 5 ? around(9 - i * .0211) : {}, i % 3 ? 8.77 : undefined);
    assert.equal(Math.round(r.parts.reduce((a, x) => a + x.v, 0) * 10), Math.round(r.total * 10), JSON.stringify(r.parts));
  }
});
test('▲▼ compare the piece with itself on an average square', () => {
  assert.deepEqual([[11.4, 8], [6, 8], [8.4, 8], [1.2, 1.1], [1.6, 1.1]].map(([v, t]) => why(ITALIAN, 'd8', v, around(t)).tone), ['up', 'down', 'mid', 'mid', 'up']);
  const r = why(ITALIAN, 'd8', 11.4, around(9.6), 8.8);
  assert.match(r.verdict, /better here/); assert.deepEqual(r.parts.map(p => p.v), [8.8, .8, 1.8]);
});
test('a piece in the way has a negative value, and that is said', () => {
  const r = why(ITALIAN, 'd3', -5.5, around(-5.2)); assert.equal(r.tone, 'down'); assert.match(r.verdict, /in the way: without it, White/);
});
test('few possible squares: no made-up comparison', () => {
  const r = why(ITALIAN, 'c5', 4, { a3: 1, b4: 2 }); assert.equal(r.tone, 'mid'); assert.ok(!r.parts.some(x => /average square/.test(x.label)) && !r.facts.some(f => /For the net/.test(f)));
});
test('without "eval" it says why the comparison is missing, but value and facts stay', () => {
  const r = why(ITALIAN, 'c5', 8, {}, 7.9, false); assert.match(r.verdict, /cannot be told with this version/); assert.equal(r.total, 8); assert.ok(r.facts.length > 1);
});
test('what can be seen on the board', () => {
  const has = (fen: string, sq: string, re: RegExp, yes = true) => { const f = why(fen, sq).facts.join(' | '); assert.equal(re.test(f), yes, `${sq}: ${f}`); };
  has('7k/P5pp/8/8/8/8/6PP/6K1 w - - 0 1', 'a7', /Passed, one square from promotion.*Isolated/);
  has('7k/P5pp/8/8/8/8/6PP/6K1 w - - 0 1', 'g2', /Passed|Isolated|Doubled/, false);
  has('7k/8/8/8/p7/8/P5PP/6K1 b - - 0 1', 'a4', /Passed/, false);
  has('7k/8/8/8/p7/P7/P5PP/6K1 w - - 0 1', 'a2', /Doubled/);
  has('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'a1', /Reaches 12 squares of 14.*Open file/);
  has(ITALIAN, 'a1', /Reaches 0 squares.*closed by its own pawn/);
  has(ITALIAN, 'e5', /Attacked by ♘f3, defended by ♘c6/);
  has(ITALIAN, 'c5', /bishop pair/);
  has('6k1/8/8/3q4/8/8/8/3R2K1 b - - 0 1', 'd5', /Attacked by ♖d1, undefended/);
});
test('with the real Stockfish: same scale as the shown value, and only reachable squares', { skip: !existsSync(bin), timeout: 20000 }, async () => {
  const a = new AuxEngine(bin, [], 1), x = await a.xray(ITALIAN), start = await a.xray(START); a.dispose();
  assert.ok(typeof x !== 'string' && typeof start !== 'string');
  assert.ok(Object.keys(x.there.d8).length > 15 && x.there.d8.a3 < x.values.d8 - 2, 'on a3, where it gets taken, the queen is worth much less');
  assert.ok(Object.keys(x.there.c5).length && Object.keys(x.there.c5).every(q => (q.charCodeAt(0) + Number(q[1])) % 2 === ('c'.charCodeAt(0) + 5) % 2));
  assert.ok(Object.keys(x.there.f7).every(q => !/[18]/.test(q)));
  assert.ok(Math.abs(start.values.d1 - start.values.d8) < 2, `the queen does not depend on who moves: ${start.values.d1} and ${start.values.d8}`);
  assert.ok(start.opening.queen > 6 && start.opening.pawn < 3);
});
test('with the real Stockfish: the pawn holding a piece, and the piece preventing mate', { skip: !existsSync(bin), timeout: 20000 }, async () => {
  const a = new AuxEngine(bin, [], 1), HOLDS = 'r4rk1/pp3ppp/2p5/3pN3/3P1b2/2P5/PP3PPP/R4RK1 b - - 0 18', BACK = '4r1k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1';
  const x = await a.xray(HOLDS), y = await a.xray(BACK), z = await a.xray('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'); a.dispose();
  assert.ok(typeof x !== 'string' && typeof y !== 'string', String(y));
  const p = posOf(HOLDS), d4 = worths(p, x).find(w => w.sq === 'd4')!;
  assert.ok(d4.v > 4, `d4 is worth ${d4.v}`); assert.match(explain(p, d4, x).facts[0], /Without it, (Black would play ♗xe5|Black's ♗xe5 would be much stronger)/);
  assert.equal(vital(y).find(m => m.sq === 'd1')?.mate, 1); assert.ok(!('d1' in y.values));
  assert.equal(z, 'THERE_IS_MATE_IN_SIGHT');
});
