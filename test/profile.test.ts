import test from 'node:test';
import assert from 'node:assert/strict';
import { archive, KEEP, mistakesOf, parsePlayed, phaseOf, strength, summary, type Played } from '../src/lib/profile.ts';

const game = (o: Partial<Played>): Played => ({ id: Math.random().toString(36), when: 0, game: 'chess', variant: 'standard', opponent: 'Maia 1500', elo: 1500, side: 'white', outcome: 'won', moves: 30, hints: 0, opening: null, pgn: '1. e4', mistakes: null, ...o });

test('profile: the archive keeps the most recent games, a game finished again replaces itself', () => {
  let list: Played[] = [];
  for (let i = 0; i < KEEP + 5; i++) list = archive(list, game({ id: `g${i}` }));
  assert.equal(list.length, KEEP);
  assert.equal(list[0]?.id, `g${KEEP + 4}`);
  list = archive(list, game({ id: 'g100', outcome: 'lost' }));
  assert.equal(list.filter(g => g.id === 'g100').length, 1);
  assert.equal(list[0]?.outcome, 'lost');
});

test('profile: phases of the game, and your mistakes counted by phase', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.equal(phaseOf(start, 10), 'opening');
  assert.equal(phaseOf(start, 30), 'middlegame');
  assert.equal(phaseOf('4k3/pp3ppp/8/8/8/8/PP2RPPP/4K1N1 w - - 0 40', 60), 'endgame', 'a rook and a knight: 8 points');
  const end = '4k3/8/8/8/8/8/8/R3K3 w - - 0 50';
  const m = mistakesOf([
    { ply: 5, glyph: '?', fen: start, side: 'white' }, { ply: 6, glyph: '??', fen: start, side: 'black' },
    { ply: 41, glyph: '?!', fen: start, side: 'white' }, { ply: 91, glyph: '??', fen: end, side: 'white' }, { ply: 93, fen: end, side: 'white' },
  ], 'white', true);
  assert.deepEqual(m, { opening: [0, 1, 0], middlegame: [1, 0, 0], endgame: [0, 0, 1] });
  assert.deepEqual(mistakesOf([{ ply: 91, glyph: '??', fen: 'x', side: 'white' }], 'white', false), { opening: [0, 0, 0], middlegame: [0, 0, 1], endgame: [0, 0, 0] }, 'other games: no endgame by material');
});

test('profile: strength from the opponents with a rating, at least three games, at most 800 from their average', () => {
  assert.equal(strength([game({}), game({})], 'chess'), null);
  assert.deepEqual(strength([game({ elo: 1500 }), game({ elo: 1700, outcome: 'lost' }), game({ elo: 1600, outcome: 'draw' }), game({ elo: null }), game({ game: 'shogi' })], 'chess'), { elo: 1600, games: 3 });
  assert.deepEqual(strength([game({ elo: 1100 }), game({ elo: 1100 }), game({ elo: 1100 })], 'chess'), { elo: 1500, games: 3 }, 'all won: +400');
});

test('profile: summary of results, the phase with most mistakes, openings worst first', () => {
  const ph = (o: number, mg: number, e: number) => ({ opening: [0, o, 0], middlegame: [0, mg, 0], endgame: [0, 0, e] }) as Played['mistakes'];
  const list = [
    game({ opening: 'Sicilian Defense', outcome: 'lost', mistakes: ph(1, 2, 3), hints: 2 }), game({ opening: 'Sicilian Defense', outcome: 'draw', mistakes: ph(0, 1, 1) }),
    game({ opening: 'Italian Game', outcome: 'won' }), game({ opening: 'Italian Game', outcome: 'won' }), game({ opening: 'French Defense', outcome: 'lost' }),
    game({ game: 'xiangqi' }),
  ];
  const s = summary(list, 'chess');
  assert.deepEqual([s.games, s.won, s.draw, s.lost, s.hints, s.reviewed, s.worst], [5, 2, 1, 2, 2, 2, 'endgame']);
  assert.deepEqual(s.phases.map(p => p.perGame), [.5, 1.5, 2]);
  assert.deepEqual(s.openings, [{ name: 'Sicilian Defense', games: 2, score: 25 }, { name: 'Italian Game', games: 2, score: 100 }], 'played once: left out');
  assert.equal(summary(list, 'shogi').games, 0);
});

test('profile: saved data is checked game by game', () => {
  const good = game({ id: 'ok' });
  assert.deepEqual(parsePlayed([good, { ...good, id: 1 }, { ...good, game: 'checkers' }, { ...good, mistakes: { opening: [1, 2] } }, null, 'x']).map(g => g.id), ['ok']);
  assert.deepEqual(parsePlayed('nope'), []);
});
