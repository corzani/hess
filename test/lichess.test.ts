import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINES, siblings } from '../core/catalog.ts';
import { Manager } from '../core/manager.ts';
import { Registry, type Entry } from '../core/registry.ts';
import { openSession } from '../core/session.ts';
import { chessBoard, gameDef, GAMES, rulesFor, TOP_GAMES, variantOf } from '../shared/games/index.ts';
import { checksLeft, LICHESS, lichessRules, pocketsOf, type LichessId } from '../shared/games/lichess.ts';
import type { ServerMsg } from '../shared/types.ts';
import { fake, logOf, tmp, until } from './support/util.ts';
import { join } from 'node:path';

/** Le posizioni iniziali come le scrive il Fairy-Stockfish vero ("d" dopo "position startpos"). */
const FAIRY_START: Record<LichessId, string> = {
  crazyhouse: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[] w KQkq - 0 1',
  atomic: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  kingofthehill: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  '3check': 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 3+3 0 1',
  horde: 'rnbqkbnr/pppppppp/8/1PP2PP1/PPPPPPPP/PPPPPPPP/PPPPPPPP/PPPPPPPP w kq - 0 1',
  racingkings: '8/8/8/8/8/8/krbnNBRK/qrbnNBRQ w - - 0 1',
  antichess: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1',
};
/** Gioca le mosse (UCI) e dà la posizione dopo. */
const after = (id: LichessId, fen: string, ...moves: string[]) => moves.reduce((f, u) => { const s = rulesFor(id).play(f, u); assert.ok(s, `${u} in ${f}`); return s.fen; }, fen);

test('varianti di Lichess: giochi figli degli scacchi, con la loro scheda fra le varianti e la scacchiera degli scacchi', () => {
  assert.deepEqual(TOP_GAMES.map(g => g.id), ['chess', 'capablanca', 'xiangqi', 'shogi', 'draughts']);
  assert.deepEqual(gameDef('chess').variants!.map(v => v.game ?? v.id).slice(0, 2 + LICHESS.length), ['standard', '960', ...LICHESS]);
  for (const id of LICHESS) {
    const g = gameDef(id);
    assert.deepEqual([g.parent, g.maia, g.worth, chessBoard(id), variantOf(id)], ['chess', false, false, true, null], id);
    assert.equal(g.rules.start, FAIRY_START[id], `${id}: posizione iniziale come quella di Fairy-Stockfish`);
    assert.equal(g.rules.fen(FAIRY_START[id]), FAIRY_START[id]);
  }
  assert.ok(gameDef('crazyhouse').pockets && !gameDef('atomic').pockets);
  assert.ok(!chessBoard('xiangqi') && chessBoard('chess'));
});

test('crazyhouse: il pezzo preso va in mano, si rimette in gioco (P@d5), non in prima traversa né se lascia il re sotto scacco', () => {
  const z = rulesFor('crazyhouse');
  const f = after('crazyhouse', z.start, 'e2e4', 'd7d5', 'e4d5');
  assert.deepEqual(pocketsOf(f), { white: { p: 1 }, black: {} });
  const d = z.play(after('crazyhouse', f, 'g8f6'), 'P@e6')!;
  assert.deepEqual([d.uci, d.san], ['P@e6', 'P@e6']);
  assert.deepEqual(pocketsOf(d.fen), { white: {}, black: {} });
  assert.equal(z.fromSan(after('crazyhouse', f, 'g8f6'), 'P@e6'), 'P@e6');
  assert.equal(z.play(after('crazyhouse', f, 'g8f6'), 'P@e8'), null, 'pedone in ottava');
  assert.equal(z.play(after('crazyhouse', f, 'g8f6'), 'N@e6'), null, 'cavallo che non ha');
  assert.deepEqual(z.squares('P@e6'), ['e6', 'e6']);
  // Scacco: si para anche mettendo un pezzo in mezzo.
  const check = '4k3/8/8/8/8/8/8/r3K3[N] w - - 0 1';
  assert.ok(z.isCheck(check)); assert.ok(z.play(check, 'N@d1')); assert.equal(z.play(check, 'N@h5'), null);
  assert.equal(z.ending('k7/8/8/8/8/8/8/K7[Q] w - - 0 1'), null, 'con la donna in mano non c\'è patta per materiale');
  assert.equal(z.ending('k7/8/8/8/8/8/8/K7[] w - - 0 1')?.why, 'Materiale insufficiente per vincere');
});

test('atomica, re della collina, tre scacchi: finiscono come su Lichess', () => {
  // Atomica: Cxf7 fa saltare in aria f7, e8, ... e il re nero.
  const at = 'rnbqkbnr/ppppp1pp/8/5p2/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 0 1';
  const boom = rulesFor('atomic').play(after('atomic', at, 'f3e5', 'a7a6'), 'e5d7')!;
  assert.deepEqual(rulesFor('atomic').ending(boom.fen), { winner: 'white', why: 'Re saltato in aria' });
  // Re della collina: il re in e4 vince subito.
  const hill = rulesFor('kingofthehill').play('4k3/8/8/8/8/3K4/8/8 w - - 0 1', 'd3e4')!;
  assert.deepEqual(rulesFor('kingofthehill').ending(hill.fen), { winner: 'white', why: 'Re al centro' });
  // Tre scacchi: al terzo scacco si vince, e la posizione conta gli scacchi rimasti.
  const t = rulesFor('3check'), one = '4k3/8/8/8/8/8/8/R3K3 w - - 1+3 0 1';
  assert.deepEqual(checksLeft(one), { white: 1, black: 3 });
  const third = t.play(one, 'a1a8')!;
  assert.deepEqual(t.ending(third.fen), { winner: 'white', why: 'Terzo scacco' });
  assert.deepEqual(checksLeft(t.play(t.start, 'e2e4')!.fen), { white: 3, black: 3 });
});

test('orda, corsa dei re, antiscacchi: regole e fine partita', () => {
  // Orda: il Nero vince quando il Bianco non ha più pezzi.
  assert.deepEqual(rulesFor('horde').ending('4k3/8/8/8/8/8/8/8 w - - 0 1'), { winner: 'black', why: 'Orda distrutta' });
  assert.ok(rulesFor('horde').play(rulesFor('horde').start, 'f1f3') === null && rulesFor('horde').play(rulesFor('horde').start, 'a4a5'));
  // Corsa dei re: vietato dare scacco; vince chi arriva in ottava traversa.
  const r = rulesFor('racingkings');
  assert.equal(r.play(r.start, 'h2h3')?.san, 'Kh3');
  assert.equal(r.play('8/8/8/8/8/8/k7/6RK w - - 0 1', 'g1g2'), null, 'la torre in g2 darebbe scacco');
  assert.equal(r.ending('6K1/k7/8/8/8/8/8/8 b - - 0 1'), null, 'il Nero può ancora pareggiare arrivando anche lui');
  assert.deepEqual(r.ending(r.play('6K1/k7/8/8/8/8/8/8 b - - 0 1', 'a7a8')!.fen), { winner: null, why: 'Tutti e due i re in ottava traversa' });
  assert.deepEqual(r.ending('6K1/8/8/8/8/8/k7/8 b - - 0 1'), { winner: 'white', why: 'Re in ottava traversa' });
  // Antiscacchi: mangiare è obbligatorio, si promuove anche a re, vince chi resta senza pezzi.
  const a = rulesFor('antichess'), take = after('antichess', a.start, 'e2e4', 'd7d5');
  assert.equal(a.play(take, 'g1f3'), null); assert.ok(a.play(take, 'e4d5'));
  assert.deepEqual(a.promotions('8/P7/8/8/8/8/8/7k w - - 0 1', 'a7', 'a8'), ['q', 'n', 'r', 'b', 'k']);
  assert.equal(a.play('8/P7/8/8/8/8/8/7k w - - 0 1', 'a7a8k')?.san, 'a8=K');
  assert.deepEqual(a.ending('8/8/8/8/8/8/8/7k w - - 0 1'), { winner: 'white', why: 'Ha dato via tutti i pezzi' });
});

test('varianti nel PGN: intestazione Variant, posizione di partenza, e la minaccia passa il tratto senza perdere mano né scacchi', () => {
  const z = rulesFor('crazyhouse');
  const text = z.writeGame({ headers: new Map([['White', 'A']]), start: z.start, moves: [{ san: 'e4', children: [{ san: 'd5', children: [{ san: 'exd5', children: [] }] }] }] });
  assert.match(text, /\[Variant "Crazyhouse"\]/); assert.doesNotMatch(text, /FEN/);
  const [g] = z.readGames(text);
  assert.equal(g.start, z.start); assert.equal(g.moves[0].children[0].children[0].san, 'exd5');
  // Un PGN di Lichess, con i pezzi rimessi in gioco.
  const [h] = z.readGames('[Variant "Crazyhouse"]\n\n1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. P@b4 *');
  assert.equal(h.moves[0].children[0].children[0].children[0].children[0].children[0].children[0].san, 'P@b4');
  const t = rulesFor('3check');
  assert.match(t.writeGame({ headers: new Map(), start: '4k3/8/8/8/8/8/8/R3K3 w - - 1+3 0 1', moves: [] }), /\[Variant "Three-check"\][\s\S]*\[FEN "4k3\/8\/8\/8\/8\/8\/8\/R3K3 w - - 1\+3 0 1"\]/);
  assert.equal(t.passTurn('4k3/8/8/8/8/8/8/R3K3 w - - 1+3 0 1'), '4k3/8/8/8/8/8/8/R3K3 b - - 1+3 0 1');
  assert.equal(z.passTurn('4k3/8/8/8/4P3/8/8/4K3[Nq] b - e3 0 1'), '4k3/8/8/8/4P3/8/8/4K3[Nq] w - - 0 1');
});

test('motori: Fairy-Stockfish serve tutte le varianti con lo stesso file, e solo lui ne riceve le posizioni', async () => {
  const fairy = ENGINES.find(e => e.id === 'fairy')!;
  for (const v of LICHESS) {
    const c = ENGINES.find(e => e.id === `fairy-${v}`)!;
    assert.deepEqual([c.game, c.dialect, c.same], [v, { variant: v }, 'fairy']);
  }
  assert.ok(siblings(fairy).length >= 9);

  const log = join(tmp(), 'l'), sl = join(tmp(), 's'), reg = new Registry(tmp()), got: ServerMsg[] = [];
  const fz: Omit<Entry, 'slot'> = { ...fake('fz', 'Fairy-Stockfish 14', '--variants', '--log', log), game: 'crazyhouse', dialect: { variant: 'crazyhouse' } };
  for (const e of [fz, fake('sf', 'Stockfish 19', '--log', sl)]) reg.put(e);
  const s = openSession(reg, new Manager(reg), m => got.push(m));
  const z = rulesFor('crazyhouse'), moves = ['e2e4', 'd7d5', 'e4d5', 'g8f6', 'P@e6'], end = after('crazyhouse', z.start, ...moves);
  s.receive({ t: 'analyse', job: 1, fen: z.start, moves, engines: ['fz', 'sf'], multipv: 2, movetime: 200, game: 'crazyhouse' });
  await until(() => got.find(m => m.t === 'status' && m.job === 1 && m.status === 'done'), 'analisi', 15000);
  const snap = got.filter((m): m is Extract<ServerMsg, { t: 'snap' }> => m.t === 'snap' && m.job === 1).at(-1)!;
  assert.equal(snap.engine, 'fz');
  for (const l of snap.snap.lines) assert.ok(z.play(end, l.pv[0]), l.pv.join(' '));
  assert.ok(logOf(log).includes('setoption name UCI_Variant value crazyhouse'));
  assert.ok(logOf(log).includes(`position fen ${z.start} moves ${moves.join(' ')}`));
  assert.ok(!logOf(sl).some(l => l.startsWith('position')), 'Stockfish non riceve posizioni di crazyhouse');
  s.receive({ t: 'threat', job: 2, fen: end, game: 'crazyhouse' });
  await until(() => got.find(m => m.t === 'threat'), 'minaccia', 15000);
  s.receive({ t: 'play', job: 3, fen: z.start, moves, opponent: { kind: 'engine', id: 'fz' }, game: 'crazyhouse' });
  const p = await until(() => got.find((m): m is Extract<ServerMsg, { t: 'played' }> => m.t === 'played'), 'mossa', 15000);
  assert.ok(p.move && z.play(end, p.move), String(p.move));
  s.close();
});
