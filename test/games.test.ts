import test from 'node:test';
import assert from 'node:assert/strict';
import { chess, chess960Number } from '../shared/games/chess.ts';
import { GAMES, gameDef, isGame, rulesFor, variantOf } from '../shared/games/index.ts';
import { START } from './support/util.ts';

test('elenco dei giochi: scacchi, xiangqi, shogi e dama, tutti con le loro regole', () => {
  assert.deepEqual(GAMES.filter(g => !g.parent).map(g => g.id), ['chess', 'capablanca', 'xiangqi', 'shogi', 'draughts']);
  assert.deepEqual([gameDef('draughts').size, gameDef('draughts').maia, gameDef('draughts').ffish], [{ files: 10, ranks: 10 }, false, undefined]);
  assert.equal(rulesFor('chess'), chess);
  for (const g of GAMES) assert.equal(rulesFor(g.id).id, g.id);
  assert.deepEqual(gameDef('xiangqi').sides, { white: 'Rosso', black: 'Nero' });
  assert.ok(gameDef('chess').maia && !gameDef('xiangqi').maia && !gameDef('shogi').worth);
  for (const x of ['chess', 'shogi']) assert.ok(isGame(x));
  for (const x of ['dama', '', null, 3]) assert.ok(!isGame(x), String(x));
});

test('scacchi: posizione, tratto e numero di semimosse', () => {
  assert.equal(chess.start, START);
  assert.ok(chess.isFen(START) && chess.isFen('8/8/8/8/8/8/8/K6k b'));
  for (const t of ['1. e4 e5', `${START}\n1. e4`, 'ciao']) assert.ok(!chess.isFen(t), t);
  assert.equal(chess.fen('4k3/8/8/8/8/8/8/4K3 w'), '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  assert.throws(() => chess.fen('8/8/8/8/8/8/8/8 w - - 0 1'));
  assert.equal(chess.turn(START), 'white');
  assert.equal(chess.turn('4k3/8/8/8/8/8/8/4K3 b - - 0 12'), 'black');
  assert.equal(chess.ply('4k3/8/8/8/8/8/8/4K3 b - - 0 12'), 23);
});

test('scacchi: mosse, arrocco in due scritture, promozione e case da evidenziare', () => {
  assert.deepEqual(chess.play(START, 'g1f3'), { uci: 'g1f3', san: 'Nf3', fen: 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1' });
  assert.equal(chess.play(START, 'e2e5'), null); assert.equal(chess.play(START, 'pippo'), null);
  const castle = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  assert.equal(chess.play(castle, 'e1h1')!.uci, 'e1g1'); assert.equal(chess.play(castle, 'e1g1')!.san, 'O-O');
  assert.deepEqual(chess.dests(START).get('g1')!.sort(), ['f3', 'h3']); assert.equal(chess.dests(START).get('e1'), undefined);
  const promo = '7k/P7/8/8/8/8/8/K7 w - - 0 1';
  assert.deepEqual(chess.promotions(promo, 'a7', 'a8'), ['q', 'n', 'r', 'b']);
  assert.deepEqual(chess.promotions(promo, 'a1', 'a2'), []);
  assert.deepEqual(chess.squares('e7e8q'), ['e7', 'e8']); assert.equal(chess.squares(''), null);
  assert.equal(chess.fromSan(START, 'Nf3'), 'g1f3'); assert.equal(chess.fromSan(castle, 'O-O-O'), 'e1c1'); assert.equal(chess.fromSan(START, 'Ke2'), null);
  assert.equal(chess.show('Nbxd2+'), '♘bxd2+');
});

test('scacchi: fine partita dalla posizione e dalla storia', () => {
  const mate = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  assert.ok(chess.isCheck(mate)); assert.ok(!chess.isCheck(START));
  assert.deepEqual(chess.ending(mate), { winner: 'black', why: 'Scacco matto' });
  assert.deepEqual(chess.ending('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), { winner: null, why: 'Stallo' });
  assert.equal(chess.ending(START), null);
  // La ripetizione conta solo con la storia; la posizione da sola non basta.
  const a = START, b = chess.play(a, 'g1f3')!.fen, c = chess.play(b, 'g8f6')!.fen, d = chess.play(c, 'f3g1')!.fen;
  const dance = [a, b, c, d];
  assert.equal(chess.outcome([...dance, a], []), null);
  assert.deepEqual(chess.outcome([...dance, ...dance, a], []), { winner: null, why: 'Tripla ripetizione' });
  assert.equal(chess.ending('4k3/8/8/8/8/8/8/R3K3 b - - 100 80'), null);
  assert.equal(chess.outcome(['4k3/8/8/8/8/8/8/R3K3 b - - 100 80'], [])!.why, '50 mosse senza catture né mosse di pedone');
});

test('scacchi: per la minaccia passa il tratto e toglie la presa al varco', () => {
  assert.equal(chess.passTurn('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1'), '4k3/8/8/3pP3/8/8/8/4K3 b - - 0 1');
  assert.equal(chess.passTurn('4k3/8/8/8/8/8/8/4K3 b - - 3 9'), '4k3/8/8/8/8/8/8/4K3 w - - 3 9');
});

test('scacchi: PGN letto e riscritto, con posizione iniziale; FEN sbagliata segnalata senza buttare le altre partite', () => {
  const [g] = chess.readGames('[White "A"]\n[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n\n1. e4 (1. e3 Kd7) Kd8 *');
  assert.equal(g.start, '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
  assert.deepEqual(g.moves.map(m => m.san), ['e4', 'e3']); assert.equal(g.moves[0].children[0].san, 'Kd8');
  const out = chess.writeGame(g);
  assert.match(out, /\[FEN "4k3\/8\/8\/8\/8\/8\/4P3\/4K3 w - - 0 1"\]/); assert.match(out, /1\. e4 \( 1\. e3 Kd7 \) 1\.\.\. Kd8/);
  assert.doesNotMatch(chess.writeGame({ headers: new Map(), start: START, moves: [] }), /FEN/);
  const two = chess.readGames('[FEN "x"]\n\n1. e4 *\n\n[White "B"]\n\n1. d4 *');
  assert.deepEqual(two.map(x => x.start), [null, START]);
});

test('varianti: gli scacchi hanno Classici, Fischer Random (che parte da una delle 960, mai la normale) e quelle di Lichess; gli altri giochi nessuna', () => {
  assert.deepEqual(gameDef('chess').variants!.map(v => v.id).slice(0, 2), ['standard', '960']);
  assert.equal(variantOf('chess')!.id, 'standard'); assert.equal(variantOf('chess', 'boh')!.id, 'standard');
  assert.equal(variantOf('chess', 'standard')!.start, undefined, 'i classici partono dalla posizione di sempre');
  const fr = variantOf('chess', '960')!;
  for (let i = 0; i < 50; i++) { const n = chess960Number(fr.start!()); assert.ok(n !== null && n !== 518, String(n)); }
  for (const g of ['xiangqi', 'shogi', 'draughts'] as const) assert.equal(variantOf(g, '960'), null);
});
