import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFfish } from '../host/node/ffish.ts';
import { ffishReady } from '../shared/games/ffish.ts';
import { gameDef, rulesFor } from '../shared/games/index.ts';
import { parseRawPgn } from '../shared/games/pgn.ts';
import { XIANGQI_START as S, xiangqi as x } from '../shared/games/xiangqi.ts';
import { layoutArrows } from '../src/lib/arrows.ts';
import { addMove, mainline, newTree, treeFromRecord, writeTree } from '../src/lib/tree.ts';
import { outcome } from '../src/lib/play.ts';

test.before(() => loadFfish());

test('xiangqi è disponibile, con Rosso e Nero e una scacchiera 9×10', () => {
  assert.ok(ffishReady());
  assert.equal(rulesFor('xiangqi'), x);
  assert.deepEqual(gameDef('xiangqi').size, { files: 9, ranks: 10 });
  assert.deepEqual(gameDef('xiangqi').sides, { white: 'Rosso', black: 'Nero' });
});

test('posizioni: si riconoscono, si completano e quelle sbagliate si rifiutano', () => {
  assert.ok(x.isFen(S)); assert.ok(!x.isFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 'quella degli scacchi no');
  assert.equal(x.fen('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w'), S);
  for (const bad of ['rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/RNBAKABNR w - - 0 1', '8/8/8/8/8/8/8/8 w - - 0 1', 'xyz w'])
    assert.throws(() => x.fen(bad), bad);
  assert.equal(x.turn(S), 'white'); assert.equal(x.ply(S), 0);
  assert.equal(x.ply('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR b - - 1 1'), 1);
});

test('mosse: legali, illegali, decima traversa, notazione e case', () => {
  assert.deepEqual(x.play(S, 'h3e3'), { uci: 'h3e3', san: 'Che3', fen: 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR b - - 1 1' });
  for (const bad of ['h3h11', 'a1a5', 'e1e3', 'pippo', '']) assert.equal(x.play(S, bad), null, bad);
  const after = x.play(S, 'h3e3')!.fen;
  assert.equal(x.play(after, 'h10g8')!.san, 'Hg8', 'cavallo nero dalla decima traversa');
  assert.deepEqual(x.dests(S).get('b1')!.sort(), ['a3', 'c3']);
  assert.deepEqual(x.dests(after).get('b10')!.sort(), ['a8', 'c8']);
  assert.deepEqual(x.squares('h10g8'), ['h10', 'g8']); assert.equal(x.squares('h0g8'), null);
  assert.deepEqual(x.promotions(S, 'a4', 'a5'), []);
  // Notazione SAN di Fairy-Stockfish e WXF dei libri.
  assert.equal(x.fromSan(S, 'Che3'), 'h3e3'); assert.equal(x.fromSan(S, 'C2=5'), 'h3e3'); assert.equal(x.fromSan(S, 'Hc3'), 'b1c3'); assert.equal(x.fromSan(S, 'Qd4'), null);
  assert.equal(x.passTurn(S).split(' ')[1], 'b');
});

test('i re non possono guardarsi, e chi non può muovere perde', () => {
  assert.deepEqual(x.dests('4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1').get('e1')!.sort(), ['d1', 'f1'], 'e2 metterebbe i re faccia a faccia');
  const mate = '3k5/4R4/3R5/9/9/9/9/9/9/4K4 b - - 0 1';
  assert.ok(x.isCheck(mate)); assert.deepEqual(x.ending(mate), { winner: 'white', why: 'Scacco matto' });
  // Nero senza mosse e senza scacco: a xiangqi ha perso.
  const stuck = '3k5/8R/9/9/9/9/9/4R4/9/5K3 b - - 0 1';
  assert.ok(!x.isCheck(stuck));
  assert.deepEqual(x.ending(stuck), { winner: 'white', why: 'Nessuna mossa possibile: perde chi deve muovere' });
  assert.equal(x.ending(S), null);
  assert.deepEqual(x.ending('4k4/9/9/9/9/9/9/9/9/3K5 w - - 0 1'), { winner: null, why: 'Materiale insufficiente per dare matto' });
});

test('ripetizione: tre volte la stessa posizione è patta', () => {
  let n = newTree(x).root;
  const dance = ['h1g3', 'h10g8', 'g3h1', 'g8h10'];
  for (const u of dance) n = addMove(x, n, u)!;
  const path = () => { const out = []; for (let c: typeof n | null = n; c; c = c.parent) out.unshift(c); return out; };
  assert.equal(outcome(x, path()), null);
  for (const u of dance) n = addMove(x, n, u)!;
  assert.deepEqual(outcome(x, path()), { score: '1/2-1/2', why: 'Tripla ripetizione' });
});

test('PGN di xiangqi: varianti, commenti, notazioni miste, e andata e ritorno', () => {
  const text = '[Event "Prova"]\n[Variant "xiangqi"]\n\n1. C2=5 {centrale} Hg8 (1... Che8 2. Hc3) 2. Hc3 $1 ; fine riga\n Hc8 1-0';
  const [g] = x.readGames(text);
  assert.equal(g.headers.get('Event'), 'Prova'); assert.equal(g.start, S);
  const t = treeFromRecord(x, g);
  assert.deepEqual(mainline(t.root).map(n => n.uci), ['', 'h3e3', 'h10g8', 'b1c3', 'b10c8']);
  assert.deepEqual(t.root.children[0].children.map(c => c.san), ['Hg8', 'Che8']);
  const out = writeTree(t);
  assert.match(out, /\[Variant "xiangqi"\]/); assert.match(out, /1\. Che3 Hg8 \( 1\.\.\. Che8 2\. Hc3 \) 2\. Hc3 Hc8/);
  assert.equal(writeTree(treeFromRecord(x, x.readGames(out)[0])), out, 'si rilegge uguale');
  const from = x.readGames(`[FEN "4k4/9/9/9/9/9/9/9/4R4/3K5 w - - 0 1"]\n\n1. Re3 *`)[0];
  assert.match(writeTree(treeFromRecord(x, from)), /\[FEN "4k4\/9\/9\/9\/9\/9\/9\/9\/4R4\/3K5 w - - 0 1"\]/);
  assert.equal(x.readGames('[FEN "rotta"]\n\n1. Che3 *')[0].start, null);
  assert.equal(x.readGames('ciao come va').length, 1, 'parole qualsiasi: una partita da cui nessuna mossa entra');
  assert.deepEqual(mainline(treeFromRecord(x, x.readGames('ciao come va')[0]).root).length, 1);
});

test('lettore di PGN generico: più partite, varianti annidate, commenti su più righe', () => {
  const games = parseRawPgn('[White "A"]\n\n1. a b (1... c (1... d e) 2. f) 2. g {un commento\nsu due righe} h *\n\n[White "B"]\n\n1. z *');
  assert.equal(games.length, 2);
  const [a] = games;
  assert.deepEqual(a.moves.map(m => m.san), ['a']);
  assert.deepEqual(a.moves[0].children.map(m => m.san), ['b', 'c', 'd']);
  assert.deepEqual(a.moves[0].children[1].children.map(m => m.san), ['f']);
  assert.deepEqual(a.moves[0].children[2].children.map(m => m.san), ['e']);
  assert.deepEqual(a.moves[0].children[0].children.map(m => m.san), ['g']);
  assert.deepEqual(a.moves[0].children[0].children[0].children.map(m => m.san), ['h']);
  assert.equal(games[1].headers.get('White'), 'B');
  assert.deepEqual(parseRawPgn(''), []);
});

test('frecce su una scacchiera 9×10: la decima traversa sta in alto', () => {
  const [a] = layoutArrows([{ uci: 'a10a9', color: 1, width: .2 }], false, 9, 10);
  assert.ok(a.points.every(p => p[1] >= 0 && p[1] <= 2), 'vicino al bordo alto');
  const [b] = layoutArrows([{ uci: 'a10a9', color: 1, width: .2 }], true, 9, 10);
  assert.ok(b.points.every(p => p[1] >= 8 && p[0] >= 8), 'girata: in basso a destra');
});
