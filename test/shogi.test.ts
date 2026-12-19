import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFfish } from '../host/node/ffish.ts';
import { fromEngine, toEngine } from '../shared/games/dialect.ts';
import { gameDef, rulesFor } from '../shared/games/index.ts';
import { SHOGI_START as S, shogi as r } from '../shared/games/shogi.ts';
import { fenToSfen, isSfen, moveFromUsi, moveToUsi, sfenFromText } from '../shared/games/usi.ts';
import { layoutArrows } from '../src/lib/arrows.ts';
import { outcome } from '../src/lib/play.ts';
import { addMove, mainline, newTree, treeFromRecord, writeTree } from '../src/lib/tree.ts';

test.before(() => loadFfish());
const SFEN = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
const line = (fen: string, ...moves: string[]) => moves.reduce((f, m) => { const s = r.play(f, m); assert.ok(s, `${m} legale`); return s!.fen; }, fen);

test('shogi è disponibile: Sente e Gote, 9×9 con i pezzi in mano', () => {
  assert.equal(rulesFor('shogi'), r);
  assert.deepEqual([gameDef('shogi').size, gameDef('shogi').sides, gameDef('shogi').hands], [{ files: 9, ranks: 9 }, { white: 'Sente', black: 'Gote' }, ['p', 'l', 'n', 's', 'g', 'b', 'r']]);
});

test('case e mosse fra Fairy-Stockfish e USI, andata e ritorno', () => {
  for (const [fairy, usi] of [['c3c4', '7g7f'], ['b2h8+', '8h2b+'], ['P@e5', 'P*5e'], ['g9h8', '3a2b'], ['a1i9', '9i1a']]) {
    assert.equal(moveToUsi(fairy), usi); assert.equal(moveFromUsi(usi), fairy);
  }
  assert.equal(moveToUsi('(none)'), '(none)');
});

test('SFEN: la posizione iniziale, i pezzi in mano e il turno del Gote', () => {
  assert.equal(fenToSfen(S), SFEN);
  assert.equal(sfenFromText(SFEN), S);
  assert.equal(r.fen(`sfen ${SFEN}`), S);
  const mid = line(S, 'c3c4', 'g7g6', 'b2h8+', 'g9h8'); // il Sente ha preso un alfiere, e il Gote anche
  assert.match(mid, /\[Bb\] w /);
  assert.equal(fenToSfen(mid), 'lnsgkg1nl/1r5s1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b Bb 5');
  assert.equal(r.fen(fenToSfen(mid)).split(' ').slice(0, 2).join(' '), mid.split(' ').slice(0, 2).join(' '), 'andata e ritorno');
  // Lo SFEN non ha il contatore delle semimosse senza catture: si confrontano posizione e turno.
  const gote = line(S, 'c3c4'), same = (f: string) => f.split(' ').slice(0, 2).join(' ');
  assert.equal(fenToSfen(gote).split(' ')[1], 'w'); assert.equal(same(r.fen(fenToSfen(gote))), same(gote));
  assert.equal(sfenFromText('4k4/9/9/9/9/9/9/9/4K4 b 2P3p 1'), '4k4/9/9/9/9/9/9/9/4K4[PPppp] w - - 0 1');
  assert.ok(isSfen(SFEN) && isSfen(`position sfen ${SFEN}`) && !isSfen(S));
  assert.equal(r.shareFen!(S), SFEN, 'si copia come SFEN');
});

test('posizioni: si riconoscono e quelle di altri giochi si rifiutano', () => {
  assert.ok(r.isFen(S) && r.isFen(SFEN));
  for (const bad of ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPPP/RNBQKBNR w KQkq - 0 1', 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1']) {
    assert.ok(!r.isFen(bad)); assert.throws(() => r.fen(bad));
  }
});

test('mosse, notazione Hodges, pezzi in mano e paracadutaggi', () => {
  assert.deepEqual(r.play(S, 'c3c4')!.san, 'P-7f');
  assert.equal(r.play(S, 'c3c5'), null);
  assert.equal(r.turn(line(S, 'c3c4')), 'black');
  const mid = line(S, 'c3c4', 'g7g6', 'b2h8+', 'g9h8');
  assert.equal(r.play(line(S, 'c3c4', 'g7g6'), 'b2h8+')!.san, 'Bx2b+');
  const drops = r.dests(mid).get('B@')!;
  assert.ok(drops.includes('e5') && !drops.includes('e1'), 'si paracaduta solo su case vuote');
  assert.deepEqual(r.play(mid, 'B@e5')!.san, 'B*5e');
  assert.deepEqual(r.squares('B@e5'), ['e5', 'e5']); assert.deepEqual(r.squares('b2h8+'), ['b2', 'h8']);
  assert.equal(r.fromSan(mid, 'B*5e'), 'B@e5'); assert.equal(r.fromSan(mid, 'P*5e'), null, 'pedone in mano non c\'è');
  assert.equal(r.fromSan(S, 'P-7f'), 'c3c4'); assert.equal(r.fromSan(S, '7g7f'), 'c3c4'); assert.equal(r.fromSan(S, 'c3c4'), 'c3c4');
});

test('promozione: facoltativa nella zona, obbligata dove il pezzo non potrebbe più muovere', () => {
  const after = line(S, 'c3c4', 'g7g6');
  assert.deepEqual(r.promotions(after, 'b2', 'h8'), ['+', ''], 'l\'alfiere sceglie');
  assert.deepEqual(r.promotions(S, 'c3', 'c4'), [], 'fuori dalla zona nessuna scelta');
  const pawn = 'k8/4P4/9/9/9/9/9/9/4K4[] w - - 0 1';
  assert.deepEqual(r.promotions(pawn, 'e8', 'e9'), ['+'], 'pedone sull\'ultima traversa: per forza');
});

test('fine partita: matto, sennichite, e il pedone paracadutato non può dare matto', () => {
  const mate = 'k8/9/1G7/9/9/9/9/9/4K4[G] w - - 0 1';
  const end = r.play(mate, 'G@b8')!;
  assert.deepEqual(r.ending(end.fen), { winner: 'white', why: 'Scacco matto' });
  // uchifuzume: dare matto paracadutando un pedone è vietato (qui il re non avrebbe scampo).
  const pawn = 'kl7/9/1G7/9/9/9/9/9/4K4[P] w - - 0 1';
  assert.equal(r.play(pawn, 'P@a8'), null); assert.ok(!r.dests(pawn).get('P@')!.includes('a8'), 'nemmeno sulla scacchiera');
  assert.ok(r.play(pawn.replace('kl7', 'k8'), 'P@a8'), 'senza matto si può');
  const t = newTree(r);
  let n = t.root;
  for (let i = 0; i < 3; i++) for (const m of ['e1e2', 'e9e8', 'e2e1', 'e8e9']) n = addMove(r, n, m)!;
  assert.deepEqual(outcome(r, [t.root, ...mainline(t.root).slice(1)].slice(0, 13)), { score: '1/2-1/2', why: 'Sennichite: quattro volte la stessa posizione' });
});

test('KIF: intestazioni, "同", promozione e paracadutaggio', () => {
  const kif = `# ---- Kifu for Windows ----
開始日時：2024/01/02 10:00:00
棋戦：練習
手合割：平手
先手：山田
後手：田中
手数----指手---------消費時間--
   1 ７六歩(77)   ( 0:00/00:00:00)
   2 ３四歩(33)   ( 0:00/00:00:00)
   3 ２二角成(88)   ( 0:00/00:00:00)
   4 同　銀(31)   ( 0:00/00:00:00)
   5 ４五角打   ( 0:00/00:00:00)
   6 投了
`;
  const [g] = r.readGames(kif);
  assert.deepEqual([g.headers.get('White'), g.headers.get('Black'), g.headers.get('Event'), g.headers.get('Date')], ['山田', '田中', '練習', '2024.01.02']);
  const t = treeFromRecord(r, g);
  assert.deepEqual(mainline(t.root).slice(1).map(n => n.uci), ['c3c4', 'g7g6', 'b2h8+', 'g9h8', 'B@f5']);
  assert.deepEqual(mainline(t.root).slice(1).map(n => n.san), ['P-7f', 'P-3d', 'Bx2b+', 'Sx2b', 'B*4e']);
  assert.equal(r.readGames(kif.replace('平手', '香落ち'))[0].start, null, 'gli handicap non si leggono (ancora)');
});

test('CSA, SFEN con mosse USI, e PGN che si rilegge uguale', () => {
  const csa = 'V2.2\nN+山田\nN-田中\nPI\n+\n+7776FU\n-3334FU\n+8822UM\n-3122GI\n+0045KA\n%TORYO\n';
  const want = ['c3c4', 'g7g6', 'b2h8+', 'g9h8', 'B@f5'];
  const [c] = r.readGames(csa);
  assert.deepEqual(mainline(treeFromRecord(r, c).root).slice(1).map(n => n.uci), want);
  assert.equal(c.headers.get('White'), '山田');
  const [u] = r.readGames(`sfen ${SFEN} moves 7g7f 3c3d 8h2b+ 3a2b B*4e`);
  assert.deepEqual(mainline(treeFromRecord(r, u).root).slice(1).map(n => n.uci), want);
  const out = writeTree(treeFromRecord(r, c));
  assert.match(out, /\[Variant "shogi"\]/); assert.match(out, /B\*4e/);
  assert.equal(writeTree(treeFromRecord(r, r.readGames(out)[0])), out, 'si rilegge uguale');
});

test('motori USI: protocollo, SFEN, case e tempo tradotti nei due sensi', () => {
  const d = { usi: true };
  assert.equal(toEngine(d, 'uci'), 'usi'); assert.equal(toEngine(d, 'ucinewgame'), 'usinewgame');
  assert.equal(toEngine(d, `position fen ${S} moves c3c4 g7g6`), `position sfen ${SFEN} moves 7g7f 3c3d`);
  assert.equal(toEngine(d, 'go movetime 1000'), 'go btime 0 wtime 0 byoyomi 1000');
  assert.equal(toEngine(d, 'go nodes 500 searchmoves P@e5'), 'go nodes 500 searchmoves P*5e');
  assert.equal(toEngine(d, 'setoption name MultiPV value 3'), 'setoption name MultiPV value 3');
  assert.equal(fromEngine(d, 'usiok'), 'uciok');
  assert.equal(fromEngine(d, 'info depth 5 score cp 30 pv 7g7f 3c3d 8h2b+ P*5e'), 'info depth 5 score cp 30 pv c3c4 g7g6 b2h8+ P@e5');
  assert.equal(fromEngine(d, 'info depth 9 score mate + pv 2b3a'), 'info depth 9 score mate 99 pv h8g9');
  assert.equal(fromEngine(d, 'bestmove 7g7f ponder 3c3d'), 'bestmove c3c4 ponder g7g6');
  assert.equal(fromEngine(d, 'bestmove resign'), 'bestmove (none)');
});

test('frecce: un paracadutaggio si disegna sulla casa d\'arrivo, non da un\'altra parte', () => {
  const [a] = layoutArrows([{ uci: 'B@e5', color: 1, width: .2 }], false, 9, 9);
  assert.ok(a, 'disegnato');
  const xs = a.points.map(p => p[0]), ys = a.points.map(p => p[1]);
  assert.ok(Math.min(...xs) >= 4 && Math.max(...xs) <= 5 && Math.min(...ys) >= 4 && Math.max(...ys) <= 5, JSON.stringify(a.points));
});
