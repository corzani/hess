import { missingVariant } from '../shared/games/dialect.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ENGINES, JANGGI_NET } from '../core/catalog.ts';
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
    const [from, [to]] = [...dests][0], promo = r.promotions(d.start, from, to)[0] ?? '', wall = r.walls?.(d.start, from, to, promo)[0];
    const plain = from.endsWith('@') ? from + to : from + to + promo, uci = wall ? `${plain},${to}${wall}` : plain;
    const step = r.play(d.start, uci);
    assert.ok(step && step.san, `${d.id}: ${uci}`);
    assert.equal(r.turn(step.fen), 'black');
    assert.equal(r.ending(d.start), null);
    const pgn = r.writeGame({ headers: new Map(), start: d.start, moves: [{ san: step.san, children: [] }] });
    assert.ok(pgn.includes(`[Variant "${d.variant}"]`) && !pgn.includes('[FEN'), pgn);
    const back = r.readGames(pgn)[0];
    // Ataxx: the step onto a neighbour is the drop the engine knows.
    assert.deepEqual([back.start, r.fromSan(d.start, back.moves[0].san)], [d.start, step.uci], d.id);
  }
});

test('choice at startup: the 8×8 variants under chess, the big ones under «Big chess» with Capablanca first, the old ones under «Old and Asian chess» with makruk first', () => {
  assert.deepEqual(TOP_GAMES.map(g => g.card?.name ?? g.name), ['CHESS', 'BIG_CHESS', 'OLD_CHESS', 'Xiangqi', 'Shogi', 'DRAUGHTS', 'BOARD_GAMES']);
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
  for (const v of FAIRY.filter(x => x.id !== 'capablanca' && x.id !== 'makruk' && x.id !== 'flipello')) assert.equal(gameDef(v.id).parent, v.family === 'board' ? 'flipello' : v.family);
  // «Other board games» opens with flipello, the others among its variants.
  assert.deepEqual(gameDef('flipello').variants!.map(v => v.game ?? v.id), FAIRY.filter(v => v.family === 'board').map(v => v.id));
  assert.equal(gameDef('flipello').parent, undefined);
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
  for (const v of FAIRY) assert.deepEqual(((c => [c.game, c.dialect?.variant, c.same]))(ENGINES.find(e => e.id === `fairy-${v.id}`)!), [v.id, v.variant, 'fairy']);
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

test('more chess variants: misère, Kar Ouk, petrified walls, Cambodian first moves, walls on the bigger boards', () => {
  // Misère: being checkmated wins (fool's mate: White is mated and wins).
  assert.deepEqual(rulesFor('misere').ending(after('misere', fairyDef('misere').start, 'f2f3', 'e7e5', 'g2g4', 'd8h4')), { winner: 'white', why: 'CHECKMATED_SO_WINS' });
  // Kar Ouk: the first check wins.
  assert.deepEqual(rulesFor('karouk').ending(after('karouk', '4k3/8/8/8/8/8/8/R3K3 w - - 1+1 0 1', 'a1a8')), { winner: 'white', why: 'FIRST_CHECK' });
  // Petrified: the knight that captures on e5 turns to stone, a wall that nobody can enter.
  const pe = after('petrified', fairyDef('petrified').start, 'g1f3', 'e7e5', 'f3e5');
  assert.equal(pe.split(' ')[0], 'rnbqkbnr/pppp1ppp/8/4*3/8/8/PPPPPPPP/RNBQKB1R');
  assert.ok(![...rulesFor('petrified').dests(pe).values()].some(t => t.includes('e5')), 'nobody moves onto the stone');
  // Cambodian: the king's first move may be a knight's leap, the queen's a two-square step.
  const cam = rulesFor('cambodian').dests(fairyDef('cambodian').start);
  assert.ok(cam.get('d1')?.includes('b2') && cam.get('e1')?.includes('e3') === false && cam.get('e1')?.includes('d2'), JSON.stringify([...cam]));
  // Walls count as squares: the boards keep their size.
  assert.deepEqual(['gustav3', 'omicron', 'troitzky', 'wolf'].map(id => gameDef(id as FairyId).size), [{ files: 10, ranks: 8 }, { files: 12, ranks: 10 }, { files: 10, ranks: 10 }, { files: 8, ranks: 10 }]);
  // Dragon chess: the dragon in hand goes only onto an empty square of your first rank.
  const dr = after('dragon', fairyDef('dragon').start, 'g1f3', 'g8f6');
  assert.deepEqual(rulesFor('dragon').dests(dr).get('D@'), ['g1']);
});

test('the xiangqi family under Xiangqi, the shogi family under Shogi; janggi passes with a button and gets its net', () => {
  assert.deepEqual(gameDef('xiangqi').variants!.map(v => v.game ?? v.id), ['standard', 'janggi', 'janggimodern', 'janggitraditional', 'janggicasual', 'manchu', 'minixiangqi']);
  assert.deepEqual(gameDef('shogi').variants!.map(v => v.game ?? v.id)[0], 'standard');
  assert.ok(FAIRY.filter(v => v.family === 'shogi').every(v => gameDef(v.id).parent === 'shogi' && gameDef(v.id).sides.white === 'Sente'));
  const j = rulesFor('janggi'), s = fairyDef('janggi').start;
  assert.deepEqual(gameDef('janggi').sides, { white: 'CHO', black: 'HAN' });
  assert.equal(j.pass?.(s), 'e2e2', 'the general «moves» onto its own square');
  assert.ok(!j.dests(s).get('e2')?.includes('e2'), 'not a move on the board');
  assert.equal(j.turn(after('janggi', s, 'e2e2')), 'black');
  assert.equal(rulesFor('nocastle').pass?.(fairyDef('nocastle').start), null, 'no passing in chess');
  for (const v of FAIRY) {
    const d = ENGINES.find(e => e.id === `fairy-${v.id}`)!.dialect;
    assert.deepEqual(d, v.id.startsWith('janggi') ? { variant: v.variant, evalFile: JANGGI_NET } : { variant: v.variant }, v.id);
  }
});

test('walls and stones: the duck and the arrow are placed after the move, ataxx grows by stepping, reversi passes and counts', () => {
  const duck = rulesFor('duck'), d0 = fairyDef('duck').start;
  // After e2-e4 the duck can go on any empty square: the board asks where.
  assert.equal(duck.walls?.(d0, 'e2', 'e4').length, 32);
  assert.deepEqual(duck.dests(d0).get('e2'), ['e3', 'e4'], 'the board moves the piece first');
  assert.equal(after('duck', d0, 'e2e4,e4e5').split(' ')[0], 'rnbqkbnr/pppppppp/8/4*3/4P3/8/PPPP1PPP/RNBQKBNR');
  assert.equal(duck.play(d0, 'e2e4'), null, 'not without the duck');
  assert.deepEqual(duck.squares('e2e4,e4e5'), ['e2', 'e4']);
  // Snailtrail: the wall can only go where the piece was: no question.
  assert.deepEqual(rulesFor('snailtrail').walls?.(fairyDef('snailtrail').start, 'a1', 'b1'), ['a1']);
  assert.ok(rulesFor('amazons').walls?.(fairyDef('amazons').start, 'd1', 'd5').includes('d1'), 'the arrow may go back where the queen was');
  // Ataxx: a step onto a neighbour is a new stone (a drop for the engine), a jump of two moves the stone.
  const ax = rulesFor('ataxx'), a0 = fairyDef('ataxx').start;
  assert.deepEqual(ax.dests(a0).get('g1')?.sort(), ['e1', 'e2', 'e3', 'f1', 'f2', 'f3', 'g2', 'g3']);
  assert.deepEqual([ax.play(a0, 'g1f2')?.uci, ax.play(a0, 'g1e1')?.uci], ['P@f2', 'g1e1']);
  assert.equal(after('ataxx', a0, 'g1f2').split(' ')[0], 'P5p/7/7/7/7/5P1/p5P', 'the stone stays on g1');
  // Reversi: no place to put a stone, so the side passes (a button); a full board is counted.
  const fl = 'pppppppp/pppppppp/pppppppp/pppppppp/pppppppp/pppppppp/pppppppp/PPPPPPP1[Pp] w - - 0 1';
  assert.equal(rulesFor('flipello').pass?.(fl), 'a1a1');
  assert.deepEqual(rulesFor('flipello').ending('pppppppp/pppppppp/pppppppp/pppppppp/pppppppp/pppppppp/pppppppp/PPPPPPPp[Pp] w - - 0 1'), { winner: 'black', why: 'MORE_STONES' });
  // Breakthrough: the first pawn on the far side wins; Clobber: whoever cannot move has lost.
  assert.deepEqual(rulesFor('breakthrough').ending(after('breakthrough', '8/P7/8/8/8/8/p7/8 w - - 0 1', 'a7a8')), { winner: 'white', why: 'REACHED_GOAL' });
  assert.deepEqual(rulesFor('clobber').ending(after('clobber', '5/5/5/5/5/Pp3 w - - 0 1', 'a1b1')), { winner: 'white', why: 'LAST_MOVE_WINS' });
});
test('missingVariant: only a variant the engine lists among its UCI_Variant choices is accepted', () => {
  const old = ['id name Fairy-Stockfish 14.0.1', 'option name UCI_Variant type combo default chess var chess var xiangqi', 'uciok'];
  assert.equal(missingVariant({ variant: 'duck' }, old), 'duck');
  assert.equal(missingVariant({ variant: 'xiangqi' }, old), null);
  assert.equal(missingVariant(undefined, old), null);
  // An engine without the option (Pikafish) is not judged here.
  assert.equal(missingVariant({ variant: 'xiangqi' }, ['id name Pikafish', 'uciok']), null);
});

test('Kyoto and micro shogi: a piece from the hand may go down promoted; the board asks, the engine writes "+L@e1"', () => {
  for (const [id, fen, drop] of [['kyotoshogi', '1+n1sP/+pk3/5/5/+LSK+N1[L] w - - 1 3', 'L@e1'], ['micro', 'kb1rp/1s3/5/3S1/PR2K[Bb] w - - 0 4', 'B@c4']] as const) {
    const r = rulesFor(id), sq = drop.slice(2), piece = drop.slice(0, 2);
    assert.ok(r.dests(fen).get(piece)?.includes(sq), `${id}: ${piece} can go to ${sq}`);
    assert.deepEqual(r.promotions(fen, piece, sq), ['+', ''], `${id}: promote or not`);
    assert.equal(r.play(fen, `${drop}+`), null, '"+" after a drop is a check in the notation, not a promotion');
    assert.equal(r.play(fen, `+${drop}`)?.uci, `+${drop}`, 'as the engine writes it');
    assert.equal(r.play(fen, drop)?.uci, drop);
    assert.deepEqual(r.squares(`+${drop}`), [sq, sq]);
    // Saved and read back: the promoted drop is written as the engine writes it, so two pieces promoting alike stay apart.
    const st = r.play(fen, `+${drop}`);
    assert.match(st?.san ?? '', new RegExp(`^\\+${piece.replace('@', '@')}${sq}[+#]?$`));
    assert.equal(r.fromSan(fen, st?.san ?? ''), `+${drop}`);
  }
  // Kyoto: the lance and the knight in hand both go down as a gold; each is still its own move.
  const two = '1+n1sP/+pk3/5/5/+LSK+N1[LN] w - - 1 3', r = rulesFor('kyotoshogi');
  for (const m of ['+L@c3', '+N@c3']) assert.equal(r.fromSan(two, r.play(two, m)?.san ?? ''), m);
  // Plain shogi drops ask nothing.
  assert.deepEqual(rulesFor('minishogi').promotions('rbsgk/4p/5/P4/KGSBR[P] w - - 0 2', 'P@', 'c3'), []);
});
