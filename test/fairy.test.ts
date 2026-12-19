import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ENGINES } from '../core/catalog.ts';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { loadFfish } from '../host/node/ffish.ts';
import { ff } from '../shared/games/ffish.ts';
import { FAIRY, fairyDef, handOf, sizeOf, type FairyId } from '../shared/games/fairy.ts';
import { chessBoard, gameDef, rulesFor, TOP_GAMES, variantOf } from '../shared/games/index.ts';
import type { ServerMsg } from '../shared/types.ts';
import { fake, logOf, tmp, until } from './support/util.ts';

await loadFfish();
/** Gioca le mosse e dà la posizione dopo. */
const after = (id: FairyId, fen: string, ...moves: string[]) => moves.reduce((f, u) => { const s = rulesFor(id).play(f, u); assert.ok(s, `${u} in ${f}`); return s.fen; }, fen);

test('varianti di Fairy-Stockfish: partenza come la scrive ffish, misura, pezzi con un nome, prime mosse, PGN', () => {
  for (const d of FAIRY) {
    const r = rulesFor(d.id), g = gameDef(d.id);
    assert.equal(r.fen(ff().startingFen(d.variant)), d.start, `${d.id}: posizione iniziale`);
    assert.equal(r.fen(d.start), d.start);
    assert.ok(r.isFen(d.start) && !r.isFen('1. e4'), d.id);
    assert.deepEqual(g.size, sizeOf(d.start));
    assert.ok(!chessBoard(d.id) && g.ffish && !g.maia && !g.worth, d.id);
    // Ogni lettera della posizione (anche in mano) ha nome e disegno.
    for (const c of new Set(d.start.split(' ')[0].toLowerCase().replace(/[^a-z]/g, ''))) assert.ok(fairyDef(d.id).pieces[c], `${d.id}: manca il pezzo ${c}`);
    const dests = r.dests(d.start);
    assert.ok(dests.size, `${d.id}: nessuna mossa`);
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

test('scelta all\'avvio: le varianti 8×8 fra gli scacchi, quelle grandi negli «Scacchi grandi», con Capablanca per prima', () => {
  assert.deepEqual(TOP_GAMES.map(g => g.card?.name ?? g.name), ['Scacchi', 'Scacchi grandi', 'Xiangqi', 'Shogi', 'Dama']);
  const big = gameDef('capablanca');
  assert.deepEqual(big.variants!.map(v => v.game ?? v.id), FAIRY.filter(v => v.family === 'capablanca').map(v => v.id));
  assert.equal(big.variants![0].game, undefined, 'Capablanca è il gioco stesso');
  assert.equal(variantOf('capablanca')!.id, 'capablanca');
  for (const v of FAIRY.filter(x => x.family === 'chess')) assert.ok(gameDef('chess').variants!.some(x => x.game === v.id), v.id);
  for (const v of FAIRY.filter(x => x.id !== 'capablanca')) assert.equal(gameDef(v.id).parent, v.family);
  assert.deepEqual([gameDef('grand').size, gameDef('gardner').size, gameDef('chancellor').size], [{ files: 10, ranks: 10 }, { files: 5, ranks: 5 }, { files: 9, ranks: 9 }]);
  assert.deepEqual(gameDef('seirawan').hands, ['h', 'e']);
});

test('Seirawan: il falco entra dove un pezzo lascia la prima traversa; si sceglie il pezzo, o nessuno', () => {
  const r = rulesFor('seirawan'), s = fairyDef('seirawan').start;
  assert.deepEqual(r.promotions(s, 'g1', 'f3'), ['h', 'e', '']);
  assert.deepEqual(r.promotions(s, 'e2', 'e4'), [], 'il pedone non fa entrare niente');
  const f = after('seirawan', s, 'g1f3h');
  assert.equal(f.split(' ')[0], 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKBHR[Eeh]');
  assert.deepEqual(handOf(f), { white: { e: 1 }, black: { h: 1, e: 1 } });
  assert.equal(r.play(s, 'H@e4'), null, 'non si mette dove si vuole');
  assert.deepEqual(r.squares('g1f3h'), ['g1', 'f3']);
});

test('pezzi in mano: cavallo in tasca, Capahouse, piazzamento iniziale', () => {
  const pk = fairyDef('pocketknight').start;
  const f = after('pocketknight', pk, 'N@e4');
  assert.deepEqual([handOf(f).white, rulesFor('pocketknight').squares('N@e4'), rulesFor('pocketknight').dests(pk).get('N@')!.length], [{}, ['e4', 'e4'], 32]);
  const cap = after('capahouse', fairyDef('capahouse').start, 'e2e4', 'f7f5', 'e4f5');
  assert.deepEqual(handOf(cap).white, { p: 1 });
  assert.ok(rulesFor('capahouse').play(after('capahouse', cap, 'a7a6'), 'P@e6'));
  const pl = fairyDef('placement').start;
  assert.ok(rulesFor('placement').dests(pl).get('K@')!.every(sq => sq.endsWith('1')), 'si mette in prima traversa');
  assert.equal(rulesFor('placement').play(pl, 'e2e4'), null, 'prima si piazzano i pezzi');
});

test('fine partita: cinque scacchi, estinzione, tre re, perdenti, armageddon', () => {
  const five = rulesFor('5check');
  const one = after('5check', '4k3/8/8/8/8/8/8/R3K3 w - - 1+5 0 1', 'a1a8');
  assert.deepEqual(five.ending(one), { winner: 'white', why: 'Quinto scacco' });
  // Estinzione: presa l'unica donna nera, il Nero ha perso (anche senza scacco).
  const ext = after('extinction', 'rnb1kbnr/ppp1pppp/8/3q4/8/8/PPP1PPPP/RNBQKBNR w KQkq - 0 1', 'd1d5');
  assert.deepEqual(rulesFor('extinction').ending(ext), { winner: 'white', why: 'Estinto un tipo di pezzo' });
  // Tre re a testa: chi ne perde uno ha perso.
  const tk = 'kk5k/8/8/8/8/8/7R/KK5K w - - 0 1';
  assert.equal(rulesFor('threekings').ending(tk), null);
  assert.deepEqual(rulesFor('threekings').ending(after('threekings', tk, 'h2h8')), { winner: 'white', why: 'Preso un re' });
  const lo = rulesFor('losers').ending('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  assert.deepEqual(lo?.why, 'Rimasto col solo re');
  // Armageddon: lo stallo (patta) è vittoria del Nero.
  assert.deepEqual(rulesFor('armageddon').ending('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), { winner: 'black', why: 'Stallo: è patta, quindi vince il Nero' });
  assert.equal(rulesFor('5check').passTurn('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 5+5 0 2'), 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 5+5 0 2');
});

test('motori: Fairy-Stockfish riceve la variante col suo nome, analizza, minaccia e gioca anche a Capablanca', async () => {
  for (const v of FAIRY) assert.deepEqual(((c => [c.game, c.dialect, c.same]))(ENGINES.find(e => e.id === `fairy-${v.id}`)!), [v.id, { variant: v.variant }, 'fairy']);
  const log = join(tmp(), 'l'), sl = join(tmp(), 's'), reg = new Registry(tmp()), got: ServerMsg[] = [];
  const fz: Omit<Entry, 'slot'> = { ...fake('fz', 'Fairy-Stockfish 14', '--variants', '--log', log), game: 'capablanca', dialect: { variant: 'capablanca' } };
  for (const e of [fz, fake('sf', 'Stockfish 19', '--log', sl)]) reg.put(e);
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const r = rulesFor('capablanca'), moves = ['e2e4', 'e7e5', 'h1i3'], end = after('capablanca', r.start, ...moves);
  s.receive({ t: 'analyse', job: 1, fen: r.start, moves, engines: ['fz', 'sf'], multipv: 2, movetime: 200, game: 'capablanca' });
  await until(() => got.find(m => m.t === 'status' && m.job === 1 && m.status === 'done'), 'analisi', 15000);
  const snap = got.filter((m): m is Extract<ServerMsg, { t: 'snap' }> => m.t === 'snap' && m.job === 1).at(-1)!;
  assert.equal(snap.engine, 'fz');
  for (const l of snap.snap.lines) assert.ok(r.play(end, l.pv[0]), l.pv.join(' '));
  assert.ok(logOf(log).includes('setoption name UCI_Variant value capablanca'));
  assert.ok(logOf(log).includes(`position fen ${r.start} moves ${moves.join(' ')}`));
  assert.ok(!logOf(sl).some(l => l.startsWith('position')), 'Stockfish non riceve posizioni di Capablanca');
  s.receive({ t: 'threat', job: 2, fen: end, game: 'capablanca' });
  await until(() => got.find(m => m.t === 'threat'), 'minaccia', 15000);
  s.receive({ t: 'play', job: 3, fen: r.start, moves, opponent: { kind: 'engine', id: 'fz' }, game: 'capablanca' });
  const p = await until(() => got.find((m): m is Extract<ServerMsg, { t: 'played' }> => m.t === 'played'), 'mossa', 15000);
  assert.ok(p.move && r.play(end, p.move), String(p.move));
  s.close();
});
