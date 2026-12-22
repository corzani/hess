import test from 'node:test';
import assert from 'node:assert/strict';
import { atTurnStart, clk, clkComments, face, flagged, goTimes, hasClock, newClock, onLine, parseClock, remaining, saveClock, showTime, tcName, timeControls, timeout } from '../src/lib/clock.ts';
import type { GameId } from '../shared/games/index.ts';
import { addMove, exportTree, newTree } from '../src/lib/tree.ts';
import { chess } from '../shared/games/chess.ts';
import { lichessRules } from '../shared/games/lichess.ts';

const tc = { base: 180, inc: 2, byo: 0 };

test('clock: each move costs the time spent and gains the increment; the same line changes nothing', () => {
  let c = newClock(tc, 0);
  assert.deepEqual(remaining(c, [], 'white', 5000), { white: 175000, black: 180000 }, 'White is thinking');
  c = onLine(c, ['e2e4'], 'white', 5000);
  assert.deepEqual(c.moves, [{ uci: 'e2e4', left: 177000 }]);
  assert.equal(onLine(c, ['e2e4'], 'white', 9000), c, 'nothing new');
  c = onLine(c, ['e2e4', 'e7e5'], 'white', 8000);
  assert.deepEqual(atTurnStart(c, ['e2e4', 'e7e5'], 'white'), { white: 177000, black: 179000 });
  assert.deepEqual(remaining(c, ['e2e4', 'e7e5'], 'white', 10000), { white: 175000, black: 179000 });
  assert.deepEqual(goTimes(c, ['e2e4', 'e7e5'], 'white', 10000), { wtime: 175000, btime: 179000, winc: 2000, binc: 2000 });
});

test('clock: a game started with Black to move times Black first', () => {
  const c = onLine(newClock(tc, 0), ['e7e5'], 'black', 4000);
  assert.deepEqual(atTurnStart(c, ['e7e5'], 'black'), { white: 180000, black: 178000 });
});

test('clock: taking back puts the clocks back to how they were after the last move still there', () => {
  let c = newClock(tc, 0);
  c = onLine(c, ['e2e4'], 'white', 5000);
  c = onLine(c, ['e2e4', 'e7e5'], 'white', 8000);
  c = onLine(c, ['e2e4', 'e7e5', 'g1f3'], 'white', 60000);
  c = onLine(c, ['e2e4'], 'white', 70000);
  assert.deepEqual(c.moves, [{ uci: 'e2e4', left: 177000 }]);
  assert.equal(c.since, 70000, 'the move starts again now');
  assert.deepEqual(remaining(c, ['e2e4'], 'white', 70000), { white: 177000, black: 180000 });
  // Another line from there: the moves that differ are forgotten.
  c = onLine(onLine(c, ['e2e4', 'c7c5'], 'white', 71000), ['d2d4'], 'white', 72000);
  assert.deepEqual(c.moves, []);
});

test('clock: the side to move loses when its time reaches zero', () => {
  const c = onLine(newClock({ base: 60, inc: 0, byo: 0 }, 0), ['e2e4'], 'white', 1000);
  assert.equal(flagged(c, ['e2e4'], 'white', 60999), null);
  assert.equal(flagged(c, ['e2e4'], 'white', 61000), 'black');
  assert.equal(flagged(newClock({ base: 60, inc: 0, byo: 0 }, 0), [], 'white', 60000), 'white', 'before any move too');
});

test('out of time: loses, unless the other side could never mate (a draw, as on Lichess)', () => {
  assert.deepEqual(timeout(chess, chess.start, 'white'), { score: '0-1', why: 'WHITE_OUT_OF_TIME' });
  assert.deepEqual(timeout(chess, chess.start, 'black'), { score: '1-0', why: 'BLACK_OUT_OF_TIME' });
  // Black has only the king: White's flag falls, but Black cannot mate.
  assert.deepEqual(timeout(chess, '4k3/8/8/8/8/8/8/3QK3 w - - 0 1', 'white'), { score: '1/2-1/2', why: 'TIME_OUT_INSUFFICIENT_MATERIAL' });
  assert.deepEqual(timeout(chess, '4k3/8/8/8/8/8/8/3QK3 w - - 0 1', 'black'), { score: '1-0', why: 'BLACK_OUT_OF_TIME' });
  assert.equal(timeout(chess, '4k3/8/8/8/8/8/8/2N1K3 b - - 0 1', 'black').score, '1/2-1/2', 'a knight alone cannot mate');
  // The Lichess variants have their own rule: in crazyhouse pieces can come back from the hand.
  const zh = lichessRules('crazyhouse');
  assert.ok(zh.canMate, 'the variants say who can mate');
  assert.equal(timeout(zh, zh.start, 'white').score, '0-1');
});

test('clock: shown as m:ss, with tenths in the last ten seconds; in the PGN as Lichess writes it', () => {
  assert.equal(showTime(180000), '3:00');
  assert.equal(showTime(65000), '1:05');
  assert.equal(showTime(64001), '1:05', 'whole seconds round up, so it never shows 0:00 with time left');
  assert.equal(showTime(3_700_000), '1:01:40');
  assert.equal(showTime(9950), '0:09.9');
  assert.equal(showTime(-5), '0:00.0');
  assert.equal(clk(272500), '[%clk 0:04:32]');
  assert.equal(clk(3_725_000), '[%clk 1:02:05]');
});

test('clock in the PGN: TimeControl and the time left after each move of the line that was timed', () => {
  const t = newTree(chess, undefined, new Map([['TimeControl', '180+2']]));
  let n = t.root;
  for (const u of ['e2e4', 'e7e5', 'g1f3']) n = addMove(chess, n, u)!;
  let c = newClock(tc, 0);
  c = onLine(c, ['e2e4'], 'white', 5000);
  c = onLine(c, ['e2e4', 'e7e5'], 'white', 8000);
  const comments = clkComments(c, ['e2e4', 'e7e5', 'g1f3']);
  assert.deepEqual(comments, ['[%clk 0:02:57]', '[%clk 0:02:59]'], 'only the moves the clock saw');
  const pgn = exportTree(t, comments);
  assert.match(pgn, /\[TimeControl "180\+2"\]/);
  assert.match(pgn, /1\. e4 \{ \[%clk 0:02:57\] \} e5 \{ \[%clk 0:02:59\] \} 2\. Nf3 \*/);
  assert.deepEqual(chess.readGames(pgn)[0]?.moves[0]?.san, 'e4', 'and it reads back');
  assert.doesNotMatch(exportTree(t), /%clk/, 'without a clock, no comments');
});

test('clock saved and read back: the time spent on the move in progress is kept; anything else is dropped', () => {
  const c = onLine(newClock(tc, 0), ['e2e4'], 'white', 5000);
  const saved = JSON.parse(JSON.stringify(saveClock(c, 12000)));
  const back = parseClock(saved, 100_000)!;
  assert.deepEqual(back.moves, c.moves);
  assert.equal(back.since, 100_000 - 7000);
  assert.deepEqual(remaining(back, ['e2e4'], 'white', 100_000), { white: 177000, black: 173000 });
  for (const bad of [null, 3, {}, { tc: { base: 0, inc: 0 }, moves: [] }, { tc, moves: [{ uci: 1 }] }, { tc: { base: '180', inc: 2 }, moves: [] }])
    assert.equal(parseClock(bad, 0), null, JSON.stringify(bad));
});

test('the clock is offered in chess, its Lichess variants, xiangqi, shogi (with byoyomi) and draughts, not in the other variants yet', () => {
  assert.ok(['chess', 'crazyhouse', 'atomic', 'xiangqi', 'shogi', 'draughts'].every(g => hasClock(g as GameId)));
  assert.ok(!hasClock('capablanca'));
  assert.ok(timeControls('shogi').every(x => !x || (x.byo > 0 && x.inc === 0)), 'shogi: byoyomi');
  assert.ok(timeControls('xiangqi').every(x => !x || x.byo === 0));
  assert.deepEqual(timeControls('shogi').map(x => x && tcName(x)), [null, '5′ + 10″', '10′ + 30″', '30′ + 60″']);
});

test('byoyomi: once the main time is over every move has its period; overstepping it loses; the engine gets it', () => {
  const by = { base: 10, inc: 0, byo: 5 };
  let c = newClock(by, 0);
  // White uses 12 s on the first move: 10 of main time, 2 of the period. The main time stays at zero.
  c = onLine(c, ['e2e4'], 'white', 12_000);
  assert.equal(atTurnStart(c, ['e2e4'], 'white').white, 0);
  assert.equal(flagged(c, ['e2e4'], 'white', 12_000 + 9_000), null, 'Black still has main time');
  c = onLine(c, ['e2e4', 'e7e5'], 'white', 13_000);
  // White, in byoyomi: 4.9 s is fine, 5 s is not.
  assert.equal(flagged(c, ['e2e4', 'e7e5'], 'white', 13_000 + 4_900), null);
  assert.equal(flagged(c, ['e2e4', 'e7e5'], 'white', 13_000 + 5_000), 'white');
  assert.deepEqual(face(by, remaining(c, ['e2e4', 'e7e5'], 'white', 13_000 + 1_500).white), { ms: 3_500, byo: true });
  assert.deepEqual(face(by, 7_000), { ms: 7_000, byo: false });
  assert.deepEqual(goTimes(c, ['e2e4', 'e7e5'], 'white', 13_000), { wtime: 0, btime: 9_000, winc: 0, binc: 0, byoyomi: 5_000 });
  // A move within the period: the next one has it whole again.
  c = onLine(c, ['e2e4', 'e7e5', 'g1f3'], 'white', 17_000);
  assert.equal(atTurnStart(c, ['e2e4', 'e7e5', 'g1f3'], 'white').white, 0);
  // Saved and read back, byoyomi included; a clock saved before byoyomi has none.
  assert.deepEqual(parseClock(JSON.parse(JSON.stringify(saveClock(c, 17_000))), 17_000)?.tc, by);
  assert.deepEqual(parseClock({ tc: { base: 60, inc: 1 }, moves: [] }, 0)?.tc, { base: 60, inc: 1, byo: 0 });
});
