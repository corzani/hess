import test from 'node:test';
import assert from 'node:assert/strict';
import { addExercises, addRepertoire, allOf, answered, dayOf, dueOf, fromGame, fromRepertoire, INTERVALS, lineText, mySide, parseExercises, removeRepertoire, verdictOf, type Exercise } from '../src/lib/exercises.ts';
import { judgeGame } from '../src/lib/insight.ts';
import { addMove, mainline, newTree } from '../src/lib/tree.ts';
import { chess } from '../shared/games/chess.ts';
import type { ReviewPoint } from '../shared/types.ts';

/** A reviewed game: 1. f3? e5 2. g4?? Qh4#, with the review's points as the engine would give them. */
function reviewed() {
  const t = newTree(chess);
  let n = t.root;
  for (const u of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) n = addMove(chess, n, u)!;
  const line = mainline(t.root);
  const points = new Map<number, ReviewPoint>([
    [0, { ply: 0, score: { cp: 30 }, best: 'e2e4', pv: ['e2e4', 'e7e5', 'g1f3'], second: { move: 'd2d4', score: { cp: 25 } } }],
    [1, { ply: 1, score: { cp: -60 }, best: 'e7e5', pv: ['e7e5', 'e2e4'] }],
    [2, { ply: 2, score: { cp: -50 }, best: 'e2e4', pv: ['e2e4', 'd7d5'] }],
    [3, { ply: 3, score: { mate: -1 }, best: 'd8h4', pv: ['d8h4'] }],
    [4, { ply: 4, score: { mate: -1 }, pv: [] }],
  ]);
  const judged = judgeGame(points, line.map(x => ({ id: x.id, uci: x.uci })), 0).moves;
  return { line, points, judged };
}
const base = { turn: chess.turn, game: 'chess' as const, variant: null, from: 'You – Maia 1500, 2026.12.20', today: 100 };

test('exercises from a reviewed game: the mistakes and blunders of the chosen side, with the better move and the punishment', () => {
  const { line, points, judged } = reviewed();
  const white = fromGame({ ...base, judged, line, points, side: 'white' });
  assert.deepEqual(white.map(e => [e.played, e.best, e.glyph]), [['g2g4', 'e2e4', '??']], 'f3 is only an inaccuracy: not an exercise');
  const [e] = white;
  assert.ok(e);
  assert.equal(e.fen, line[2]!.fen, 'the position before the mistake');
  assert.deepEqual(e.line, ['e2e4', 'd7d5']); assert.deepEqual(e.score, { cp: -50 });
  assert.deepEqual(e.punish, ['d8h4'], 'what the opponent answers');
  assert.equal(e.side, 'white'); assert.equal(e.from, base.from);
  assert.deepEqual([e.box, e.due], [0, 100], 'due today');
  assert.deepEqual(fromGame({ ...base, judged, line, points, side: 'black' }), [], 'Black made no mistakes');
});

test('exercises: the same mistake is not added twice', () => {
  const { line, points, judged } = reviewed();
  const ex = fromGame({ ...base, judged, line, points, side: 'white' });
  const one = addExercises([], ex);
  assert.equal(one.added, 1);
  const two = addExercises(answeredAll(one.list), ex);
  assert.equal(two.added, 0);
  assert.equal(two.list[0]?.box, 1, 'the one already there keeps its progress');
});
const answeredAll = (l: Exercise[]) => l.map(e => answered(e, true, 100));

test('spaced repetition: right sends it 1, 3, 7, 16… days away; wrong brings it back tomorrow', () => {
  const { line, points, judged } = reviewed();
  let e = fromGame({ ...base, judged, line, points, side: 'white' })[0]!;
  const days: number[] = [];
  for (let i = 0; i < INTERVALS.length + 2; i++) { e = answered(e, true, 100); days.push(e.due - 100); }
  assert.deepEqual(days, [1, 3, 7, 16, 35, 75, 75, 75]);
  e = answered(e, false, 200);
  assert.deepEqual([e.box, e.due], [0, 201]);
});

test('due today: by game and variant, the oldest first, then the worst', () => {
  const mk = (id: string, due: number, loss: number, variant: string | null = null, game: Exercise['game'] = 'chess'): Exercise =>
    ({ kind: 'mistake', id, game, variant, fen: chess.start, side: 'white', played: 'f2f3', best: 'e2e4', line: [], score: { cp: 0 }, punish: [], glyph: '?', loss, from: '', box: 0, due });
  const list = [mk('a', 5, 10), mk('b', 3, 10), mk('c', 5, 30), mk('d', 9, 50), mk('e', 1, 10, '960'), mk('f', 1, 10, null, 'shogi')];
  assert.deepEqual(dueOf(list, 'chess', null, 5).map(e => e.id), ['b', 'c', 'a']);
  assert.deepEqual(allOf(list, 'chess', null).map(e => e.id), ['b', 'c', 'a', 'd']);
  assert.deepEqual(dueOf(list, 'chess', '960', 5).map(e => e.id), ['e']);
});

test('answers: the better move is right, the game\'s move is wrong, another move is right if the engine finds it about as good', () => {
  const { line, points, judged } = reviewed();
  const e = fromGame({ ...base, judged, line, points, side: 'white' })[0]!;
  assert.equal(verdictOf(e, 'e2e4'), 'right');
  assert.equal(verdictOf(e, 'g2g4'), 'wrong');
  assert.equal(verdictOf(e, 'd2d4'), 'ask', 'another move: the engine must say');
  assert.equal(verdictOf(e, 'd2d4', { cp: -60 }), 'good', 'about as good');
  assert.equal(verdictOf(e, 'd2d4', { cp: -250 }), 'wrong', 'clearly worse');
  // For Black the scores are seen from Black's side.
  const black = { ...e, side: 'black' as const, score: { cp: -100 } };
  assert.equal(verdictOf(black, 'a7a6', { cp: -90 }), 'good');
  assert.equal(verdictOf(black, 'a7a6', { cp: 200 }), 'wrong');
});

test('your side in a game against the computer, in either language', () => {
  const you = ['You', 'Tu'];
  assert.equal(mySide(new Map([['White', 'You'], ['Black', 'Maia 1500']]), you), 'white');
  assert.equal(mySide(new Map([['White', 'Stockfish 19'], ['Black', 'Tu']]), you), 'black');
  assert.equal(mySide(new Map([['White', 'Carlsen'], ['Black', 'Nakamura']]), you), null);
});

test('exercises saved and read back: anything not shaped like one is dropped', () => {
  const { line, points, judged } = reviewed();
  const e = fromGame({ ...base, judged, line, points, side: 'white' });
  assert.deepEqual(parseExercises(JSON.parse(JSON.stringify(e))), e);
  assert.deepEqual(parseExercises(null), []); assert.deepEqual(parseExercises({}), []);
  const bad = [{ ...e[0], game: 'tennis' }, { ...e[0], score: 3 }, { ...e[0], glyph: '?!' }, { ...e[0], line: [1] }, 7];
  assert.deepEqual(parseExercises([...bad, ...e]), e);
});

test('lines written for people, with move numbers, also starting with Black to move', () => {
  assert.equal(lineText(chess, chess.start, ['e2e4', 'e7e5', 'g1f3']), '1. e4 e5 2. ♘f3');
  const after = chess.play(chess.start, 'e2e4')!.fen;
  assert.equal(lineText(chess, after, ['e7e5', 'g1f3']), '1… e5 2. ♘f3');
  assert.equal(lineText(chess, chess.start, ['e2e4', 'e2e4', 'g1f3']), '1. e4', 'stops at an illegal move');
});

test('days are calendar days', () => {
  const d = new Date(2026, 11, 20, 23, 59).getTime(), n = new Date(2026, 11, 21, 0, 1).getTime();
  assert.equal(dayOf(n) - dayOf(d), 1);
  assert.equal(dayOf(new Date(2026, 11, 20, 0, 1).getTime()), dayOf(d));
});

test('repertoire: a card for each of your moves along the line, the moves before it kept; a changed move starts again; removed by line', () => {
  let tree = newTree(chess);
  let n = tree.root;
  for (const u of ['e2e4', 'c7c5', 'g1f3', 'd7d6', 'd2d4']) n = addMove(chess, n, u)!;
  const line = mainline(tree.root), opts = { line, turn: (f: string) => chess.turn(f), game: 'chess' as const, variant: 'standard', from: 'Sicilian Defense', today: 10 };
  const white = fromRepertoire({ ...opts, side: 'white' });
  assert.deepEqual(white.map(c => [c.best, c.path.join(' '), c.line.join(' ')]), [['e2e4', '', 'e2e4 c7c5 g1f3 d7d6 d2d4'], ['g1f3', 'e2e4 c7c5', 'g1f3 d7d6 d2d4'], ['d2d4', 'e2e4 c7c5 g1f3 d7d6', 'd2d4']]);
  assert.deepEqual(fromRepertoire({ ...opts, side: 'black' }).map(c => c.best), ['c7c5', 'd7d6']);
  let r = addRepertoire([], white);
  assert.equal(r.added, 3);
  r = addRepertoire(r.list.map(e => answered(e, true, 10)), white);
  assert.equal(r.added, 0, 'the same line again: nothing changes, schedules kept');
  assert.ok(r.list.every(e => e.box === 1));
  // 3.Nc3 instead of 3.Nf3: that position changes and starts again.
  tree = newTree(chess); n = tree.root;
  for (const u of ['e2e4', 'c7c5', 'b1c3']) n = addMove(chess, n, u)!;
  const other = fromRepertoire({ ...opts, line: mainline(tree.root), side: 'white' });
  r = addRepertoire(r.list, other);
  assert.equal(r.added, 1);
  assert.deepEqual(r.list.filter(e => e.kind === 'repertoire').map(e => [e.best, e.box]).sort(), [['b1c3', 0], ['d2d4', 1], ['e2e4', 1]]);
  // Only your move counts: no engine is asked.
  const card = r.list.find(e => e.best === 'b1c3')!;
  assert.deepEqual([verdictOf(card, 'b1c3'), verdictOf(card, 'g1f3')], ['right', 'wrong']);
  const mistake = fromGame({ ...base, ...reviewed(), side: 'white' })[0]!;
  // Removing the line from 2.Nf3 on: only the positions on it go (4.d4), the others and the mistakes stay.
  const kept = removeRepertoire([...r.list, mistake], line.slice(3).map(x => x.fen));
  assert.deepEqual(kept.map(e => e.kind === 'repertoire' ? e.best : 'mistake'), ['e2e4', 'b1c3', 'mistake']);
});

test('saved exercises from before the repertoire (without a kind) are mistakes; repertoire cards are read back', () => {
  const old = { id: 'x', game: 'chess', variant: null, fen: chess.start, side: 'white', played: 'f2f3', best: 'e2e4', line: [], score: { cp: 0 }, punish: [], glyph: '?', loss: 3, from: '', box: 0, due: 0 };
  const rep = { kind: 'repertoire', id: 'y', game: 'chess', variant: 'standard', fen: chess.start, side: 'white', best: 'e2e4', line: ['e2e4'], path: [], from: '', box: 0, due: 0 };
  assert.deepEqual(parseExercises([old, rep, { ...rep, path: 'x' }, { ...old, kind: 'other' }]).map(e => [e.id, e.kind]), [['x', 'mistake'], ['y', 'repertoire']]);
});

test('exercises of xiangqi and shogi saved before they had variants belong to their usual game', () => {
  const { line, points, judged } = reviewed();
  const [one] = fromGame({ ...base, judged, line, points, side: 'white' });
  const old = [{ ...one, game: 'xiangqi', variant: null }, { ...one, id: 's', game: 'shogi', variant: null }, { ...one, id: 'd', game: 'draughts', variant: null }];
  const back = parseExercises(JSON.parse(JSON.stringify(old)));
  assert.deepEqual(back.map(e => [e.game, e.variant]), [['xiangqi', 'standard'], ['shogi', 'standard'], ['draughts', null]]);
  assert.equal(allOf(back, 'xiangqi', 'standard').length, 1);
});
