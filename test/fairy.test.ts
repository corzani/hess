import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ENGINES } from '../core/catalog.ts';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry, type NewEntry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { loadFfish } from '../host/node/ffish.ts';
import { ff } from '../shared/games/ffish.ts';
import { FAIRY, fairyDef, handOf, sizeOf, type FairyId } from '../shared/games/fairy.ts';
import { chessBoard, gameDef, rulesFor, TOP_GAMES, variantOf } from '../shared/games/index.ts';
import type { ServerMsg } from '../shared/types.ts';
import { fake, logOf, tmp, until } from './support/util.ts';

await loadFfish();
/** Plays the moves and gives the position after. */
const after = (id: FairyId, fen: string, ...moves: string[]) => moves.reduce((f, u) => { const s = rulesFor(id).play(f, u); assert.ok(s, `${u} in ${f}`); return s.fen; }, fen);

test('Fairy-Stockfish variants: start as ffish writes it, size, named pieces, first moves, PGN', () => {
  for (const d of FAIRY) {
    const r = rulesFor(d.id), g = gameDef(d.id);
    assert.equal(r.fen(ff().startingFen(d.variant)), d.start, `${d.id}: starting position`);
    assert.equal(r.fen(d.start), d.start);
    assert.ok(r.isFen(d.start) && !r.isFen('1. e4'), d.id);
    assert.deepEqual(g.size, sizeOf(d.start));
    assert.ok(!chessBoard(d.id) && g.ffish && !g.maia && !g.worth, d.id);
    // Every letter of the position (in hand too) has a name and a drawing.
    for (const c of new Set(d.start.split(' ')[0].toLowerCase().replace(/[^a-z]/g, ''))) assert.ok(fairyDef(d.id).pieces[c], `${d.id}: piece ${c} missing`);
    const dests = r.dests(d.start);
    assert.ok(dests.size, `${d.id}: no move`);
    const [from, [to]] = [...dests][0], uci = from.endsWith('@') ? from + to : from + to + (r.promotions(d.start, from, to)[0] ?? '');
    const step = r.play(d.start, uci);
    assert.ok(step && step.san, `${d.id}: ${uci}`);
    assert.equal(r.turn(step.fen), 'black');
    assert.equal(r.ending(d.start), null);
    const pgn = r.writeGame({ headers: new Map(), start: d.start, moves: [{ san: step.san, children: [] }] });
    assert.ok(pgn.includes(`[Variant "${d.variant}"]`) && !pgn.includes('[FEN'), pgn);
    const back = r.readGames(pgn)[0];
    assert.deepEqual([back.start, r.fromSan(d.start, back.moves[0].san)], [d.start, uci], d.id);
  }
});

test('choice at startup: the 8×8 variants under chess, the big ones under «Big chess» with Capablanca first, the old ones under «Old and Asian chess» with makruk first', () => {
  assert.deepEqual(TOP_GAMES.map(g => g.card?.name ?? g.name), ['CHESS', 'BIG_CHESS', 'OLD_CHESS', 'Xiangqi', 'Shogi', 'DRAUGHTS']);
  const old = gameDef('makruk');
  assert.deepEqual(old.variants!.map(v => v.game ?? v.id), FAIRY.filter(v => v.family === 'makruk').map(v => v.id));
  assert.equal(old.variants![0].game, undefined, 'makruk is the game itself');
  for (const v of FAIRY.filter(x => x.family === 'makruk' && x.id !== 'makruk')) assert.equal(gameDef(v.id).parent, 'makruk');
  assert.deepEqual(gameDef('courier').size, { files: 12, ranks: 8 });
  const big = gameDef('capablanca');
  assert.deepEqual(big.variants!.map(v => v.game ?? v.id), FAIRY.filter(v => v.family === 'capablanca').map(v => v.id));
  assert.equal(big.variants![0].game, undefined, 'Capablanca is the game itself');
  assert.equal(variantOf('capablanca')!.id, 'capablanca');
  for (const v of FAIRY.filter(x => x.family === 'chess')) assert.ok(gameDef('chess').variants!.some(x => x.game === v.id), v.id);
  for (const v of FAIRY.filter(x => x.id !== 'capablanca' && x.id !== 'makruk')) assert.equal(gameDef(v.id).parent, v.family);
  assert.deepEqual([gameDef('grand').size, gameDef('gardner').size, gameDef('chancellor').size], [{ files: 10, ranks: 10 }, { files: 5, ranks: 5 }, { files: 9, ranks: 9 }]);
  assert.deepEqual(gameDef('seirawan').hands, ['h', 'e']);
});

test('Seirawan: the hawk enters where a piece leaves the first rank; you pick the piece, or none', () => {
  const r = rulesFor('seirawan'), s = fairyDef('seirawan').start;
  assert.deepEqual(r.promotions(s, 'g1', 'f3'), ['h', 'e', '']);
  assert.deepEqual(r.promotions(s, 'e2', 'e4'), [], 'a pawn lets nothing in');
  const f = after('seirawan', s, 'g1f3h');
  assert.equal(f.split(' ')[0], 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKBHR[Eeh]');
  assert.deepEqual(handOf(f), { white: { e: 1 }, black: { h: 1, e: 1 } });
  assert.equal(r.play(s, 'H@e4'), null, 'it cannot go anywhere you like');
  assert.deepEqual(r.squares('g1f3h'), ['g1', 'f3']);
});

test('pieces in hand: pocket knight, Capahouse, initial placement', () => {
  const pk = fairyDef('pocketknight').start;
  const f = after('pocketknight', pk, 'N@e4');
  assert.deepEqual([handOf(f).white, rulesFor('pocketknight').squares('N@e4'), rulesFor('pocketknight').dests(pk).get('N@')!.length], [{}, ['e4', 'e4'], 32]);
  const cap = after('capahouse', fairyDef('capahouse').start, 'e2e4', 'f7f5', 'e4f5');
  assert.deepEqual(handOf(cap).white, { p: 1 });
  assert.ok(rulesFor('capahouse').play(after('capahouse', cap, 'a7a6'), 'P@e6'));
  const pl = fairyDef('placement').start;
  assert.ok(rulesFor('placement').dests(pl).get('K@')!.every(sq => sq.endsWith('1')), 'placed on the first rank');
  assert.equal(rulesFor('placement').play(pl, 'e2e4'), null, 'first the pieces are placed');
});

test('game end: five-check, extinction, three kings, losers, armageddon', () => {
  const five = rulesFor('5check');
  const one = after('5check', '4k3/8/8/8/8/8/8/R3K3 w - - 1+5 0 1', 'a1a8');
  assert.deepEqual(five.ending(one), { winner: 'white', why: 'FIFTH_CHECK' });
  // Extinction: with the only black queen captured, Black has lost (even without check).
  const ext = after('extinction', 'rnb1kbnr/ppp1pppp/8/3q4/8/8/PPP1PPPP/RNBQKBNR w KQkq - 0 1', 'd1d5');
  assert.deepEqual(rulesFor('extinction').ending(ext), { winner: 'white', why: 'PIECE_TYPE_IS_EXTINCT' });
  // Three kings each: whoever loses one has lost.
  const tk = 'kk5k/8/8/8/8/8/7R/KK5K w - - 0 1';
  assert.equal(rulesFor('threekings').ending(tk), null);
  assert.deepEqual(rulesFor('threekings').ending(after('threekings', tk, 'h2h8')), { winner: 'white', why: 'KING_WAS_CAPTURED' });
  const lo = rulesFor('losers').ending('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  assert.deepEqual(lo?.why, 'ONLY_KING_IS_LEFT');
  // Armageddon: stalemate (a draw) is a win for Black.
  assert.deepEqual(rulesFor('armageddon').ending('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), { winner: 'black', why: 'STALEMATE_IS_DRAW_SO_BLACK' });
  assert.equal(rulesFor('5check').passTurn('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 5+5 0 2'), 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 5+5 0 2');
});

test('engines: Fairy-Stockfish gets the variant by its name, analyses, threatens and plays Capablanca too', async () => {
  for (const v of FAIRY) assert.deepEqual(((c => [c.game, c.dialect, c.same]))(ENGINES.find(e => e.id === `fairy-${v.id}`)!), [v.id, { variant: v.variant }, 'fairy']);
  const log = join(tmp(), 'l'), sl = join(tmp(), 's'), reg = new Registry(tmp()), got: ServerMsg[] = [];
  const fz: NewEntry = { ...fake('fz', 'Fairy-Stockfish 14', '--variants', '--log', log), game: 'capablanca', dialect: { variant: 'capablanca' } };
  for (const e of [fz, fake('sf', 'Stockfish 19', '--log', sl)]) reg.put(e);
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const r = rulesFor('capablanca'), moves = ['e2e4', 'e7e5', 'h1i3'], end = after('capablanca', r.start, ...moves);
  s.receive({ t: 'analyse', job: 1, fen: r.start, moves, engines: ['fz', 'sf'], multipv: 2, movetime: 200, game: 'capablanca' });
  await until(() => got.find(m => m.t === 'status' && m.job === 1 && m.status === 'done'), 'analysis', 15000);
  const snap = got.filter((m): m is Extract<ServerMsg, { t: 'snap' }> => m.t === 'snap' && m.job === 1).at(-1)!;
  assert.equal(snap.engine, 'fz');
  for (const l of snap.snap.lines) assert.ok(r.play(end, l.pv[0]), l.pv.join(' '));
  assert.ok(logOf(log).includes('setoption name UCI_Variant value capablanca'));
  assert.ok(logOf(log).includes(`position fen ${r.start} moves ${moves.join(' ')}`));
  assert.ok(!logOf(sl).some(l => l.startsWith('position')), 'Stockfish gets no Capablanca positions');
  s.receive({ t: 'threat', job: 2, fen: end, game: 'capablanca' });
  await until(() => got.find(m => m.t === 'threat'), 'threat', 15000);
  s.receive({ t: 'play', job: 3, fen: r.start, moves, opponent: { kind: 'engine', id: 'fz' }, game: 'capablanca' });
  const p = await until(() => got.find((m): m is Extract<ServerMsg, { t: 'played' }> => m.t === 'played'), 'move', 15000);
  assert.ok(p.move && r.play(end, p.move), String(p.move));
  s.close();
});

test('Fairy-Stockfish variants: repetition and the 50-move rule end the game; plies counted from the move number', () => {
  const nc = rulesFor('nocastle'), dance = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  const fens = (start: string, moves: string[]) => moves.reduce<string[]>((l, u) => { const s = nc.play(l.at(-1)!, u); assert.ok(s, u); return [...l, s.fen]; }, [start]);
  assert.equal(nc.outcome(fens(nc.start, dance), dance), null, 'twice is not enough');
  assert.deepEqual(nc.outcome(fens(nc.start, [...dance, ...dance]), [...dance, ...dance]), { winner: null, why: 'THREEFOLD_REPETITION' });
  const fifty = '4k3/8/8/8/8/8/8/R3K3 w - - 99 80';
  assert.deepEqual(nc.outcome(fens(fifty, ['a1a2']), ['a1a2']), { winner: null, why: 'N50_MOVE_RULE' });
  assert.equal(nc.outcome(fens('4k3/8/8/8/8/8/8/R3K3 w - - 40 80', ['a1a2']), ['a1a2']), null);
  assert.equal(nc.ply(nc.start), 0);
  assert.equal(nc.ply('4k3/8/8/8/8/8/8/R3K3 b - - 0 12'), 23, 'move 12, Black to move');
  assert.equal(nc.ply('4k3/8/8/8/8/8/8/R3K3 w - - 0'), 0, 'no move number: the first');
});

test('old and Asian chess: makruk promotes on the sixth rank by itself, sittuyin places its pieces first, a bare king loses in shatranj', () => {
  const mk = rulesFor('makruk');
  assert.deepEqual(mk.promotions('4k3/8/8/P7/8/8/8/4K3 w - - 0 1', 'a5', 'a6'), ['m'], 'only the met: no question');
  assert.match(after('makruk', '4k3/8/8/P7/8/8/8/4K3 w - - 0 1', 'a5a6m').split(' ')[0], /^4k3\/8\/M~?7\//);
  // Sittuyin: the first moves are placements from the hand, in your own half.
  const st = rulesFor('sittuyin'), s0 = fairyDef('sittuyin').start;
  assert.ok([...st.dests(s0).keys()].every(k => k.endsWith('@')), 'placements only');
  assert.deepEqual(handOf(s0).white, { k: 1, s: 2, f: 1, r: 2, n: 2 });
  const s1 = after('sittuyin', s0, 'K@e2');
  assert.equal(handOf(s1).white.k, undefined);
  // A pawn promotes to general on the spot or with a diagonal step, when the general is gone.
  assert.deepEqual(st.promotions('8/2k5/8/5P2/8/8/8/K7 w - - 0 1', 'f5', 'e6'), ['f']);
  assert.ok(st.play('8/2k5/8/5P2/8/8/8/K7 w - - 0 1', 'f5f5f'));
  // Shatranj: a bare king loses (here Black has nothing but the king and cannot take back).
  assert.deepEqual(rulesFor('shatranj').ending('4k3/P7/8/8/8/8/8/4K3 w - - 0 1'), { winner: 'white', why: 'ONLY_KING_IS_LEFT' });
  // Courier: 12 files, its own pieces.
  assert.ok(rulesFor('courier').play(fairyDef('courier').start, 'b2b3'));
});
