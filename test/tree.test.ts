import test from 'node:test';
import assert from 'node:assert/strict';
import { addMove, fig, mainline, moveNo, newTree, pathTo, posOf, readPgn, sanOf, toPgn, treeFromPgn, walkPv } from '../src/lib/tree.ts';
import { START } from './support/util.ts';

test('mosse: illegali rifiutate, doppioni ritrovati, seconda mossa = variante', () => {
  const { root } = newTree();
  for (const bad of ['e2e5', 'pippo', '', 'e7e5']) assert.equal(addMove(root, bad), null, bad);
  const e4 = addMove(root, 'e2e4')!;
  assert.equal(addMove(root, 'e2e4'), e4);
  addMove(root, 'd2d4');
  assert.deepEqual(root.children.map(c => c.san), ['e4', 'd4']);
  assert.deepEqual(pathTo(e4).map(n => n.uci), ['', 'e2e4']); assert.equal(mainline(root).at(-1), e4);
});
test('promozione, presa al varco e arrocco lungo', () => {
  const p = newTree('7k/P7/8/8/8/8/8/K7 w - - 0 1').root;
  assert.equal(addMove(p, 'a7a8q')!.san, 'a8=Q+'); assert.equal(addMove(p, 'a7a8n')!.san, 'a8=N');
  assert.equal(addMove(newTree('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1').root, 'e5d6')!.san, 'exd6');
  assert.equal(addMove(newTree('r3k3/8/8/8/8/8/8/4K3 b q - 0 1').root, 'e8c8')!.san, 'O-O-O');
});
test('numeri di mossa, anche se si parte dal nero a metà partita', () => {
  assert.deepEqual([moveNo(1), moveNo(2), moveNo(2, true), moveNo(3)], ['1.', '', '1…', '2.']);
  const t = newTree('4k3/8/8/8/8/8/4P3/4K3 b - - 0 12'); assert.equal(t.root.ply, 23);
  assert.equal(moveNo(addMove(t.root, 'e8d8')!.ply, true), '12…');
});
test('la variante del motore si ferma alla prima mossa che non sta in piedi', () => {
  assert.deepEqual(walkPv(START, 0, ['e2e4', 'e7e5', 'e4e5', 'g1f3']).map(s => s.san), ['e4', 'e5']);
  assert.equal(walkPv(START, 0, ['e2e4', 'e7e5'], 1).length, 1);
  assert.equal(sanOf(START, 'a1a8'), 'a1a8'); assert.equal(sanOf(START, 'g1f3'), 'Nf3');
});
test('figurine: solo i pezzi, non le case né l\'arrocco', () => {
  assert.deepEqual(['Nbd7', 'bxc3', 'O-O', 'e8=Q#'].map(fig), ['♘bd7', 'bxc3', 'O-O', 'e8=♕#']);
});
test('PGN: commenti, varianti annidate, intestazioni e posizione iniziale sopravvivono al giro', () => {
  const text = '[White "Anna"]\n[Black "Bo"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]\n[SetUp "1"]\n\n1. e4 {bella} Kd7 (1... Kf7 2. e5 (2. Kd2 Ke6)) 2. Kd2 $1 *';
  const once = toPgn(treeFromPgn(readPgn(text)[0])), twice = toPgn(treeFromPgn(readPgn(once)[0]));
  assert.equal(once, twice); assert.match(once, /White "Anna"/); assert.match(once, /FEN "4k3/); assert.match(once, /\( 2\. Kd2 Ke6 \)/);
});
test('PGN con una mossa impossibile: si tiene il pezzo buono', () => {
  assert.deepEqual(mainline(treeFromPgn(readPgn('1. e4 e5 2. Ke3 Nc6 *')[0]).root).map(n => n.san), ['', 'e4', 'e5']);
});
test('più partite in un file, e testo che non è un PGN', () => {
  assert.equal(readPgn('[White "A"]\n\n1. e4 *\n\n[White "B"]\n\n1. d4 *').length, 2);
  for (const t of ['', 'ciao come va', '<html>']) assert.equal(readPgn(t).length, 0, t);
});
test('posizioni impossibili rifiutate', () => {
  for (const f of ['8/8/8/8/8/8/8/8 w - - 0 1', '4k3/8/8/8/8/8/8/4K2r b - - 0 1', 'x w - - 0 1']) assert.throws(() => posOf(f), f);
});
