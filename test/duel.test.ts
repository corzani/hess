import test from 'node:test';
import assert from 'node:assert/strict';
import { gameAt, pickOpenings, standings, totalGames, type DuelGame, type DuelSetup } from '../src/lib/duel.ts';
import { bookLines } from '../shared/openings.ts';
import { parseChoice, playerChoices } from '../src/lib/play.ts';
import type { EngineInfo } from '../shared/types.ts';

const setup = (players: number, games: number, openings: string[] = []): DuelSetup => ({
  players: Array.from({ length: players }, (_, i) => ({ kind: 'maia' as const, elo: 1100 + i * 100 })),
  labels: Array.from({ length: players }, (_, i) => `P${i}`), games, movetime: 100,
  openings: openings.map(name => ({ name, moves: [] })),
});
const g = (white: number, black: number, score: DuelGame['score']): DuelGame => ({ white, black, score, why: '', plies: 1, opening: '', pgn: '' });

test('a match of two: games in pairs, the same opening with colours swapped', () => {
  const s = setup(2, 4, ['A', 'B']);
  assert.equal(totalGames(s), 4);
  assert.deepEqual([0, 1, 2, 3].map(i => gameAt(s, i)).map(x => [x.white, x.black, x.opening.name]), [[0, 1, 'A'], [1, 0, 'A'], [0, 1, 'B'], [1, 0, 'B']]);
  assert.equal(gameAt(setup(2, 2), 0).opening.moves.length, 0, 'no openings: the start');
});

test('a round robin: the pairings take turns, every player meets every other with both colours', () => {
  const s = setup(3, 2, ['A']);
  assert.equal(totalGames(s), 6);
  const all = Array.from({ length: 6 }, (_, i) => gameAt(s, i)).map(x => `${x.white}-${x.black}`);
  assert.deepEqual(all, ['0-1', '0-2', '1-2', '1-0', '2-0', '2-1']);
});

test('openings: different ones drawn at random; the book offers short lines with names', () => {
  let n = 0;
  const rnd = () => ((n = (n * 7 + 3) % 10) / 10);
  const got = pickOpenings(['a', 'b', 'c', 'd'], 3, rnd);
  assert.equal(new Set(got).size, 3);
  assert.equal(pickOpenings(['a'], 3).length, 1, 'never more than there are');
  const lines = bookLines(4, 8);
  assert.ok(lines.length > 500 && lines.every(l => l.moves.length >= 4 && l.moves.length <= 8 && l.name));
});

test('standings: points, wins draws losses, and the Elo difference with its margin', () => {
  const games = [g(0, 1, '1-0'), g(1, 0, '1/2-1/2'), g(0, 1, '1/2-1/2'), g(1, 0, '0-1')];
  const [a, b] = standings(2, games);
  assert.deepEqual([a?.player, a?.points, a?.wins, a?.draws, a?.losses, a?.games], [0, 3, 2, 2, 0, 4]);
  assert.deepEqual([b?.player, b?.points], [1, 1]);
  // 75%: about +191 Elo; the other the opposite.
  assert.equal(a?.elo, 191); assert.equal(b?.elo, -191);
  assert.ok((a?.margin ?? 0) > 100, 'four games: a wide margin');
  // All won: no Elo can be told.
  const [w] = standings(2, [g(0, 1, '1-0'), g(1, 0, '0-1')]);
  assert.deepEqual([w?.elo, w?.margin], [null, null]);
  // Nobody played yet.
  assert.deepEqual(standings(3, []).map(x => x.games), [0, 0, 0]);
  // More games, the same share: a narrower margin.
  const many = Array.from({ length: 10 }, () => games).flat();
  assert.ok((standings(2, many)[0]?.margin ?? 0) < (a?.margin ?? 0));
});

test('player choices: Maia levels, engines with their strength levels, the others at full strength', () => {
  const sf = { id: 'sf', name: 'Stockfish', strength: { min: 1320, max: 3190 } } as EngineInfo;
  const lc = { id: 'lc0', name: 'Lc0' } as EngineInfo;
  const c = playerChoices([1100, 1500], [sf, lc]);
  assert.deepEqual(c.slice(0, 2), ['maia:1100', 'maia:1500']);
  assert.ok(c.includes('eng:sf:1600') && c.includes('eng:sf:') && c.at(-1) === 'eng:lc0:');
  assert.deepEqual(parseChoice('eng:sf:1600'), { kind: 'engine', id: 'sf', elo: 1600 });
  assert.deepEqual(parseChoice('eng:lc0:'), { kind: 'engine', id: 'lc0' });
  assert.deepEqual(parseChoice('maia:1500'), { kind: 'maia', elo: 1500 });
});

test('standings: all draws give an even score and no margin (nothing to measure it by)', () => {
  const [a] = standings(2, [g(0, 1, '1/2-1/2'), g(1, 0, '1/2-1/2')]);
  assert.deepEqual([a?.elo, a?.margin, a?.points], [0, null, 1]);
});
