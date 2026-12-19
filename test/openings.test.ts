import test from 'node:test';
import assert from 'node:assert/strict';
import { chess } from '../shared/games/chess.ts';
import { inBook, openingAt, openingOfLine, theory } from '../shared/openings.ts';
import DATA from '../shared/openings.json' with { type: 'json' };
import { addMove, exportTree, newTree, writeTree, type TreeNode } from '../src/lib/tree.ts';

const after = (moves: string) => moves.split(' ').reduce((f, u) => chess.play(f, u)!.fen, chess.start);
const line = (moves: string) => moves.split(' ').reduce<string[]>((a, u) => [...a, chess.play(a.at(-1)!, u)!.fen], [chess.start]);
const NAJDORF = 'e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6';

test('l\'elenco di Lichess: 3865 aperture, tutte con mosse legali scritte come nell\'app (arrocco e1g1)', () => {
  const rows = DATA as [string, string, string][];
  assert.equal(rows.length, 3865);
  for (const [eco, name, ucis] of rows) {
    assert.match(eco, /^[A-E]\d\d$/); assert.ok(name);
    let f = chess.start;
    for (const u of ucis.split(' ')) { const st = chess.play(f, u); assert.ok(st && st.uci === u, `${name}: ${u}`); f = st.fen; }
  }
});

test('nome della posizione, anche per trasposizione; la partenza non ha nome', () => {
  const t = performance.now();
  assert.equal(openingAt(chess.start), null);
  assert.ok(performance.now() - t < 3000, 'si prepara in fretta');
  assert.deepEqual(openingAt(after('e2e4')), { eco: 'B00', name: 'King\'s Pawn Game' });
  assert.deepEqual(openingAt(after(NAJDORF)), { eco: 'B90', name: 'Sicilian Defense: Najdorf Variation' });
  assert.deepEqual(openingAt(after('e2e4 e7e5 g1f3 b8c6 f1c4')), { eco: 'C50', name: 'Italian Game' });
  // Gambetto di donna per altre strade: stessa posizione, stesso nome.
  assert.deepEqual(openingAt(after('c2c4 e7e6 d2d4 d7d5')), openingAt(after('d2d4 d7d5 c2c4 e7e6')));
  assert.ok(inBook(after('g1h3 d7d5 g2g3 e7e5')), 'posizione di passaggio verso un nome');
  assert.equal(openingAt(after('g1h3 d7d5 g2g3 e7e5')), null);
  assert.ok(!inBook(after('a2a3 h7h5 h2h4 a7a5')));
});

test('mosse di teoria: prima le principali; quelle di passaggio dicono verso dove portano', () => {
  assert.deepEqual(theory(chess.start).slice(0, 3).map(m => m.uci), ['e2e4', 'd2d4', 'c2c4']);
  const naj = theory(after(NAJDORF));
  assert.deepEqual(naj.find(m => m.uci === 'c1e3'), { uci: 'c1e3', opening: { eco: 'B90', name: 'Sicilian Defense: Najdorf Variation, English Attack' }, named: true });
  assert.ok(naj.some(m => m.uci === 'c1g5'));
  assert.deepEqual(theory(after('g1h3 d7d5 g2g3 e7e5')), [{ uci: 'f2f4', opening: { eco: 'A00', name: 'Amar Opening: Paris Gambit' }, named: true }]);
  const mid = theory(after('g1h3 d7d5'));
  assert.ok(mid.some(m => m.uci === 'g2g3' && !m.named && m.opening.name.startsWith('Amar Opening: Paris Gambit')));
  assert.deepEqual(theory(after('a2a3 h7h5 h2h4 a7a5')), []);
});

test('lungo una partita: l\'ultimo nome e la mossa che esce dal libro', () => {
  const fens = line(NAJDORF + ' c1e3 e7e5 d4b3 c8e6 f2f3 h7h6');
  const r = openingOfLine(fens);
  assert.deepEqual(r.opening, { eco: 'B90', name: 'Sicilian Defense: Najdorf Variation, English Attack' });
  assert.equal(r.left, 16); assert.ok(r.at >= 11 && r.at < 16);
  assert.deepEqual(openingOfLine(line('e2e4 e7e5')), { opening: { eco: 'C20', name: 'King\'s Pawn Game' }, at: 2, left: -1 });
  assert.deepEqual(openingOfLine([chess.start]), { opening: null, at: -1, left: -1 });
});

test('PGN copiato: ECO e nome dell\'apertura della linea principale; non nel salvataggio, e non al posto di quelli già scritti', () => {
  const t = newTree(chess);
  let n: TreeNode = t.root;
  for (const u of 'e2e4 e7e5 g1f3 b8c6 f1c4'.split(' ')) n = addMove(chess, n, u)!;
  addMove(chess, t.root, 'd2d4');
  const out = exportTree(t);
  assert.match(out, /\[ECO "C50"\]/); assert.match(out, /\[Opening "Italian Game"\]/);
  assert.doesNotMatch(writeTree(t), /Opening/);
  t.headers.set('Opening', 'Mia'); assert.doesNotMatch(exportTree(t), /Italian/);
  assert.equal(t.headers.has('ECO'), false, 'l\'albero non cambia');
});
