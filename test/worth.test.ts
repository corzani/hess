import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { AuxEngine } from '../core/aux.ts';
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

test('le voci scritte sommano esattamente al valore scritto, qualunque siano i decimali', () => {
  for (let i = 0; i < 300; i++) {
    const r = why(ITALIAN, 'd8', 5 + i * .0373, i % 5 ? around(9 - i * .0211) : {}, i % 3 ? 8.77 : undefined);
    assert.equal(Math.round(r.parts.reduce((a, x) => a + x.v, 0) * 10), Math.round(r.total * 10), JSON.stringify(r.parts));
  }
});
test('▲▼ confrontano il pezzo con sé stesso su una casa media', () => {
  assert.deepEqual([[11.4, 8], [6, 8], [8.4, 8], [1.2, 1.1], [1.6, 1.1]].map(([v, t]) => why(ITALIAN, 'd8', v, around(t)).tone), ['up', 'down', 'mid', 'mid', 'up']);
  const r = why(ITALIAN, 'd8', 11.4, around(9.6), 8.8);
  assert.match(r.verdict, /meglio qui/); assert.deepEqual(r.parts.map(p => p.v), [8.8, .8, 1.8]);
});
test('un pezzo che dà fastidio ha valore negativo, e lo si dice', () => {
  const r = why(ITALIAN, 'd3', -5.5, around(-5.2)); assert.equal(r.tone, 'down'); assert.match(r.verdict, /Dà fastidio: senza, il Bianco/);
});
test('poche case possibili: niente confronto inventato', () => {
  const r = why(ITALIAN, 'c5', 4, { a3: 1, b4: 2 }); assert.equal(r.tone, 'mid'); assert.ok(!r.parts.some(x => /casa media/.test(x.label)) && !r.facts.some(f => /Per la rete/.test(f)));
});
test('senza "eval" si dice perché manca il confronto, ma restano valore e fatti', () => {
  const r = why(ITALIAN, 'c5', 8, {}, 7.9, false); assert.match(r.verdict, /non si può dire con questa versione/); assert.equal(r.total, 8); assert.ok(r.facts.length > 1);
});
test('quello che si vede sulla scacchiera', () => {
  const has = (fen: string, sq: string, re: RegExp, yes = true) => { const f = why(fen, sq).facts.join(' | '); assert.equal(re.test(f), yes, `${sq}: ${f}`); };
  has('7k/P5pp/8/8/8/8/6PP/6K1 w - - 0 1', 'a7', /Passato, a una casa dalla promozione.*Isolato/);
  has('7k/P5pp/8/8/8/8/6PP/6K1 w - - 0 1', 'g2', /Passato|Isolato|Doppiato/, false);
  has('7k/8/8/8/p7/8/P5PP/6K1 b - - 0 1', 'a4', /Passato/, false);
  has('7k/8/8/8/p7/P7/P5PP/6K1 w - - 0 1', 'a2', /Doppiato/);
  has('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'a1', /Raggiunge 12 case su 14.*Colonna aperta/);
  has(ITALIAN, 'a1', /Raggiunge 0 case.*chiusa da un proprio pedone/);
  has(ITALIAN, 'e5', /Attaccato da ♘f3, difeso da ♘c6/);
  has(ITALIAN, 'c5', /coppia degli alfieri/);
  has('6k1/8/8/3q4/8/8/8/3R2K1 b - - 0 1', 'd5', /Attaccato da ♖d1, non difeso/);
});
test('con lo Stockfish vero: stessa scala del valore mostrato, e solo case raggiungibili', { skip: !existsSync(bin), timeout: 20000 }, async () => {
  const a = new AuxEngine(bin, [], 1), x = await a.xray(ITALIAN), start = await a.xray(START); a.dispose();
  assert.ok(typeof x !== 'string' && typeof start !== 'string');
  assert.ok(Object.keys(x.there.d8).length > 15 && x.there.d8.a3 < x.values.d8 - 2, 'in a3, dove la prendono, la donna vale molto meno');
  assert.ok(Object.keys(x.there.c5).length && Object.keys(x.there.c5).every(q => (q.charCodeAt(0) + Number(q[1])) % 2 === ('c'.charCodeAt(0) + 5) % 2));
  assert.ok(Object.keys(x.there.f7).every(q => !/[18]/.test(q)));
  assert.ok(Math.abs(start.values.d1 - start.values.d8) < 2, `la donna non dipende da chi muove: ${start.values.d1} e ${start.values.d8}`);
  assert.ok(start.opening.queen > 6 && start.opening.pawn < 3);
});
test('con lo Stockfish vero: il pedone che regge un pezzo, e il pezzo che evita il matto', { skip: !existsSync(bin), timeout: 20000 }, async () => {
  const a = new AuxEngine(bin, [], 1), HOLDS = 'r4rk1/pp3ppp/2p5/3pN3/3P1b2/2P5/PP3PPP/R4RK1 b - - 0 18', BACK = '4r1k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1';
  const x = await a.xray(HOLDS), y = await a.xray(BACK), z = await a.xray('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'); a.dispose();
  assert.ok(typeof x !== 'string' && typeof y !== 'string', String(y));
  const p = posOf(HOLDS), d4 = worths(p, x).find(w => w.sq === 'd4')!;
  assert.ok(d4.v > 4, `d4 vale ${d4.v}`); assert.match(explain(p, d4, x).facts[0], /Se non ci fosse, (il Nero giocherebbe ♗xe5|♗xe5 del Nero sarebbe molto più forte)/);
  assert.equal(vital(y).find(m => m.sq === 'd1')?.mate, 1); assert.ok(!('d1' in y.values));
  assert.equal(z, 'C\'è un matto in vista: il valore dei pezzi non conta più.');
});
