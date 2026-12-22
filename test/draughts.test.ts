import test from 'node:test';
import assert from 'node:assert/strict';
import { DRAUGHTS_START, draughts as d, fromAlg, perft, toAlg, toHubPos } from '../shared/games/draughts.ts';
import { fromHub, moveFromHub, moveToHub, toHub, type HubState } from '../shared/games/hub.ts';
import { fromEngine, toEngine } from '../shared/games/dialect.ts';
import { parseInfo } from '../shared/uci.ts';
import { layoutArrows } from '../src/lib/arrows.ts';

/** All legal moves, in the notation for people. */
function sans(fen: string) {
  const out: string[] = [];
  for (const [f, ts] of d.dests(fen)) for (const t of ts) {
    const ch = d.promotions(fen, f, t);
    for (const c of ch.length ? ch : ['']) out.push(d.play(fen, f + t + c)!.san);
  }
  return out.sort();
}
const play = (fen: string, ...moves: string[]) => moves.reduce((f, m) => { const u = d.fromSan(f, m); assert.ok(u, `${m} in ${f}`); return d.play(f, u)!.fen; }, fen);

test('draughts: squares numbered 1 to 50 ↔ board squares', () => {
  assert.deepEqual([46, 50, 1, 5, 6, 45].map(toAlg), ['a1', 'i1', 'b10', 'j10', 'a9', 'j2']);
  for (let n = 1; n <= 50; n++) assert.equal(fromAlg(toAlg(n)), n);
  assert.equal(fromAlg('a2'), 0, 'light square');
});

test('draughts: perft from the starting position, with the known values', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => perft(DRAUGHTS_START, n)), [9, 81, 658, 4265, 27117, 167140]);
});

test('draughts: FEN with ranges, kings and counters; Hub position; wrong positions', () => {
  assert.equal(d.fen('W:W31-50:B1-20'), DRAUGHTS_START);
  assert.equal(d.fen('"B:WK3,28:BK50,10."'), 'B:WK3,28:B10,K50:H0:F1');
  assert.equal(d.fen(toHubPos(DRAUGHTS_START)), DRAUGHTS_START);
  assert.equal(toHubPos('W:W28:BK19'), 'W' + 'e'.repeat(18) + 'B' + 'e'.repeat(8) + 'w' + 'e'.repeat(22));
  assert.ok(d.isFen('W:W31-50:B1-20') && d.isFen(toHubPos(DRAUGHTS_START)) && !d.isFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'));
  for (const bad of ['W:W31,31:B1', 'W:W3:B1', 'B:W20:B48', 'W:W51:B1', 'X:W1:B2', 'W:Q1']) assert.throws(() => d.fen(bad), /draughts/, bad);
  assert.equal(d.ply('B:W31:B1:H0:F12'), 23);
  assert.equal(d.turn(d.passTurn(DRAUGHTS_START)), 'black');
});

test('draughts: men also capture backwards, capturing is compulsory and of the most pieces', () => {
  assert.deepEqual(sans('W:W28,45:B33'), ['28x39'], 'backwards, and the man on 45 cannot move');
  // A capture of one (32x21) and one of two (32x12): only the one of two counts.
  assert.deepEqual(sans('W:W32:B18,27,28'), ['32x12']);
  assert.equal(d.play('W:W32:B18,27,28', d.fromSan('W:W32:B18,27,28', '32x12')!)!.fen, 'B:W12:B27:H0:F1');
  // A man crossing the last rank and going on stays a man; one ending there becomes a king.
  assert.equal(play('W:W14:B8,9,40', '14x12'), 'B:W12:B40:H0:F1');
  assert.equal(play('W:W6:B40', '6-1'), 'B:WK1:B40:H0:F1');
});

test('draughts: the king flies, captures from afar and chooses where to stop; its moves count for the 25-move rule', () => {
  assert.deepEqual(sans('W:WK46:B28'), ['46x10', '46x14', '46x19', '46x23', '46x5'].sort());
  assert.deepEqual(sans('W:WK46:B1').length, 9);
  assert.equal(play('W:WK46:B1:H4:F9', '46-5'), 'B:WK5:B1:H5:F9');
  assert.equal(play('B:WK46:B1:H4:F9', '1-7'), 'W:WK46:B7:H0:F10', 'a man moved resets the counter');
});

test('draughts: two captures between the same squares are told apart; you choose which pieces to take', () => {
  const fen = 'W:WK39:B20,23,24,34,45:H0:F62';
  const ch = d.promotions(fen, 'g3', 'e5');
  assert.equal(ch.length, 2);
  const steps = ch.map(c => d.play(fen, 'g3e5' + c)!);
  assert.deepEqual(steps.map(s => s.san).sort(), ['39x25x14x28', '39x30x19x28']);
  assert.equal(d.play(fen, 'g3e5'), null, 'start and arrival alone are not enough');
  // Both the path (39x30x19x28) and the Hub notation (start, arrival, captured pieces) are read.
  for (const s of steps) assert.equal(d.fromSan(fen, s.san), s.uci);
  const [, , ...caps] = s2n(steps[0].uci);
  assert.equal(d.fromSan(fen, `39x28x${caps.join('x')}`), steps[0].uci);
  assert.equal(d.fromSan(fen, '39x28'), null, 'ambiguous');
  assert.deepEqual(d.squares(steps[0].uci), ['g3', 'e5']);
});
const s2n = (uci: string) => (uci.match(/[a-j](?:10|[1-9])/g) ?? []).map(fromAlg);

test('draughts: game end — no moves loses; repetition; 25 moves of kings only; endings with a lone king', () => {
  assert.deepEqual(d.ending('B:W28:B'), { winner: 'white', why: 'NO_PIECES_LEFT_SIDE_TO' });
  assert.deepEqual(d.ending('B:W27,28,32,37:B22,23'), null);
  assert.deepEqual(d.ending('W:W46:B41,37'), { winner: 'black', why: 'NO_LEGAL_MOVE_SIDE_TO_MOVE' });
  // Threefold repetition.
  let fen = 'W:WK46,K50:BK1,K3', fens = [d.fen(fen)];
  for (let i = 0; i < 8; i++) { fen = play(fen, ['46-41', '1-6', '41-46', '6-1'][i % 4]); fens.push(fen); }
  assert.equal(d.outcome(fens, [])?.why, 'THREEFOLD_REPETITION');
  // 25 moves each of kings only.
  assert.equal(d.outcome(['W:WK46,K50:BK1,K3:H50:F30'], [])?.why, 'N25_MOVES_EACH_WITH_KINGS');
  assert.equal(d.outcome(['W:WK46,K50:BK1,K3:H49:F30'], []), null);
  // One king against two pieces: a draw after 5 moves each (10 plies) in that ending.
  // All positions differ (the white king wanders), so that repetition does not trigger first.
  const S = [46, 41, 36, 31, 26, 21, 16, 11, 6, 47, 42, 37, 32, 27, 22, 17, 12, 7, 2, 48, 43, 38, 33, 28, 23, 18, 13, 8, 3, 49, 44, 39, 34];
  const two = Array.from({ length: 11 }, (_, i) => `${i % 2 ? 'B' : 'W'}:WK${S[i]},K50:BK1:H${i}:F${40 + i}`);
  assert.equal(d.outcome(two, [])?.winner, null);
  assert.equal(d.outcome(two, [])!.why, 'ONE_KING_AGAINST_TWO_PIECES');
  assert.equal(d.outcome(two.slice(0, 10), []), null);
  // One king against three pieces: 16 moves each.
  const three = Array.from({ length: 33 }, (_, i) => `${i % 2 ? 'B' : 'W'}:WK${S[i]},K50,K45:BK1:H${i}:F${40 + i}`);
  assert.equal(d.outcome(three, [])!.why, 'ONE_KING_AGAINST_THREE_PIECES');
  assert.equal(d.outcome(three.slice(0, 32), []), null);
});

test('draughts: PDN read and written, with starting position and draughts results', () => {
  const pdn = '[Event "Test"]\n[GameType "20"]\n[FEN "W:W31-50:B1-20"]\n1. 32-28 19-23 2. 28x19 14x23 (2... 13x24) 2-0';
  const [g] = d.readGames(pdn);
  assert.equal(g.start, DRAUGHTS_START);
  assert.deepEqual(g.moves.map(m => m.san), ['32-28']);
  assert.equal(g.moves[0].children[0].children[0].children.length, 2, 'the variation');
  assert.equal(g.moves[0].children[0].children[0].children[0].children.length, 0, '«2-0» is the result, not a move');
  const out = d.writeGame({ ...g, start: 'W:W28:B19:H0:F1' });
  assert.match(out, /\[GameType "20"\]/); assert.match(out, /\[FEN "W:W28:B19:H0:F1"\]/); assert.match(out, /32-28/);
  assert.equal(d.readGames(d.writeGame(g))[0].moves[0].children[0].san, '19-23');
});

test('Hub: moves, greeting, options, position and search translated from and to UCI', () => {
  assert.equal(moveToHub('c3d4'), `${fromAlg('c3') || 0}-${fromAlg('d4')}`.replace(/^0/, ''));
  assert.equal(moveFromHub('28x19x23'), toAlg(28) + toAlg(19) + toAlg(23));
  assert.equal(moveFromHub('39x28x34x24x23'), [39, 28, 23, 24, 34].map(toAlg).join(''), 'captured pieces in number order');
  assert.equal(moveToHub(moveFromHub('39x28x34x24x23')), '39x28x23x24x34');
  const st: HubState = {};
  assert.equal(toHub('uci', st), 'hub');
  assert.equal(fromHub('id name=Scan version=3.0 author="Fabien Letouzey" country=France', st), 'id name Scan 3.0');
  assert.equal(fromHub('param name=tt-size value=24 type=int min=16 max=30', st), 'option name Hash type spin default 256 min 1 max 16384');
  assert.equal(fromHub('param name=threads value=1 type=int min=1 max=16', st), 'option name Threads type spin default 1 min 1 max 16');
  assert.equal(fromHub('param name=book value=true type=bool', st), 'option name book type check default true');
  assert.equal(fromHub('param name=variant value=normal type=enum values="normal killer bt"', st), 'info string', 'the app decides the variant');
  assert.equal(fromHub('wait', st), 'uciok');
  assert.equal(toHub('setoption name Hash value 64', st), 'set-param name=tt-size value=22');
  assert.equal(toHub('setoption name Threads value 3', st), 'set-param name=threads value=3');
  assert.equal(toHub('setoption name MultiPV value 3', st), '');
  assert.equal(toHub('isready', st), 'set-param name=variant value=normal\ninit');
  assert.equal(toHub('isready', st), 'ping');
  assert.equal(fromHub('ready', st), 'readyok'); assert.equal(fromHub('pong', st), 'readyok');
  assert.equal(toHub('ucinewgame', st), 'new-game');
  // Position: the one after the last irreversible move; the king moves after it are for repetitions.
  const kings = 'W:WK50,30:BK1,20:H0:F30', m = ['50-44', '1-6', '44-50'].reduce<{ f: string; u: string[] }>((a, s) => { const u = d.fromSan(a.f, s)!; return { f: d.play(a.f, u)!.fen, u: [...a.u, u] }; }, { f: kings, u: [] });
  assert.equal(toHub(`position fen ${kings} moves ${m.u.join(' ')}`, st), `pos pos=${toHubPos(kings)} moves="50-44 1-6 44-50"`);
  const men = d.fromSan(DRAUGHTS_START, '32-28')!;
  assert.equal(toHub(`position fen ${DRAUGHTS_START} moves ${men}`, st), `pos pos=${toHubPos(d.play(DRAUGHTS_START, men)!.fen)}`);
  assert.equal(toHub('go movetime 1500', st), 'level move-time=1.5\ngo analyze');
  assert.equal(toHub('go infinite', st), 'go analyze');
  assert.equal(toHub('go nodes 50', st), 'level move-time=0.05\ngo analyze');
  // Search: score in men from the side to move; ±99.xx = end of the game in (100 − xx)… plies.
  const info = fromHub('info depth=17 mean-depth=17.3 score=-0.12 nodes=3314375 time=0.476 nps=7.0 pv="32-28 17-22 28x17x22"', st);
  assert.deepEqual(parseInfo(info), { depth: 17, score: { cp: -12 }, nodes: 3314375, time: 476, nps: 7000000, pv: ['d4e5', 'c7d6', 'e5c7d6'] });
  assert.deepEqual(parseInfo(fromHub('info depth=12 score=-99.90 pv="32-37"', st))?.score, { mate: -5 });
  assert.deepEqual(parseInfo(fromHub('info depth=12 score=99.97 pv="32-37"', st))?.score, { mate: 2 });
  // In analysis Scan ends with a quick move, not the best one: the first of the line counts.
  fromHub('info depth=3 score=0.10 pv="33-28 18-23"', st);
  assert.equal(fromHub('done move=31-26 ponder=17-21', st), `bestmove ${moveFromHub('33-28')}`);
  assert.equal(fromHub('done move=31-26 ponder=17-21', st), `bestmove ${moveFromHub('31-26')} ponder ${moveFromHub('17-21')}`);
  assert.equal(fromHub('done', st), 'bestmove (none)');
  assert.match(fromHub('error message="bad position"', st), /^info string engine error: bad position/);
  // Through the dialect, with one state per process.
  const talk = {};
  assert.equal(toEngine({ hub: true }, 'isready', talk), 'set-param name=variant value=normal\ninit');
  assert.equal(toEngine({ hub: true }, 'isready', talk), 'ping');
  assert.equal(fromEngine({ hub: true }, 'wait', talk), 'uciok');
});

test('draughts: arrows read start and arrival also from captures with the captured pieces at the end', () => {
  const draw = (uci: string) => layoutArrows([{ uci, color: 1, width: 1 } as never], false, 10, 10)[0].points;
  assert.deepEqual(draw('g3e5f4'), draw('g3e5'));
});

test('Hub options of every kind become UCI options: choices, text (empty too), numbers without limits', () => {
  const st: HubState = {};
  assert.equal(fromHub('param name=style value=fast type=enum values="fast safe"', st), 'option name style type combo default fast var fast var safe');
  assert.equal(fromHub('param name=book-file value=book.txt type=string', st), 'option name book-file type string default book.txt');
  assert.equal(fromHub('param name=log value= type=string', st), 'option name log type string default <empty>');
  assert.equal(fromHub('param name=depth value=5 type=int', st), `option name depth type spin default 5 min 0 max ${2 ** 31 - 1}`);
});

test('the board drawing: men and kings of both sides on the dark squares, square 1 at the top (b10), 46 at the bottom (a1)', () => {
  assert.equal(d.boardFen!(d.start), '1m1m1m1m1m/m1m1m1m1m1/1m1m1m1m1m/m1m1m1m1m1/10/10/1M1M1M1M1M/M1M1M1M1M1/1M1M1M1M1M/M1M1M1M1M1');
  assert.equal(d.boardFen!('W:WK46:B5,K1'), '1k7m/10/10/10/10/10/10/10/10/K9', 'a black king on 1, a black man on 5, a white king on 46');
  assert.equal(d.boardFen!('W:W:B'), '10/10/10/10/10/10/10/10/10/10', 'empty board');
});

test('Hub engines with a clock: a time per move from the clock of the side to move, a 25th plus most of the increment, at most half', () => {
  const st: HubState = { init: true };
  toHub('position fen W:W31-50:B1-20', st);
  assert.equal(toHub('go wtime 100000 btime 50000 winc 2000 binc 2000', st), 'level move-time=5.6\ngo analyze');
  toHub('position fen B:W31-50:B1-20', st);
  assert.equal(toHub('go wtime 100000 btime 50000 winc 2000 binc 2000', st), 'level move-time=3.6\ngo analyze', "Black's clock");
  assert.equal(toHub('go wtime 100000 btime 1000 winc 0 binc 0', st), 'level move-time=0.05\ngo analyze', 'little time left: never below 50 ms');
  assert.equal(toHub('go wtime 100000 btime 2000 winc 5000 binc 5000', st), 'level move-time=1\ngo analyze', 'at most half of what is left');
});
