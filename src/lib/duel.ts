/**
 * Matches between engines (or Maia levels): two players, or more in a round robin. Every pairing plays games in pairs,
 * the same opening with colours swapped; the standings give points and, between two players, an estimate of the
 * Elo difference with its margin.
 */
import type { Opponent } from '../../shared/types.ts';

export interface DuelSetup {
  players: Opponent[]; labels: string[];
  /** games for each pairing (even: each opening is played with both colours) */
  games: number; movetime: number;
  /** the moves the pairs of games start from (chess: book openings; elsewhere the start) */
  openings: { name: string; moves: string[] }[];
}
export interface DuelGame { white: number; black: number; score: '1-0' | '0-1' | '1/2-1/2'; why: string; plies: number; opening: string; pgn: string }

/** Games longer than this are drawn by the app (engines can shuffle for ever in some games). */
export const MAX_PLIES = 400;
export const GAME_COUNTS = [2, 4, 10, 20, 50] as const;
export const MOVETIMES = [100, 300, 1000, 3000] as const;
export const MAX_PLAYERS = 6;

/** The pairings of a round robin: every player against every other once. */
const pairings = (n: number) => Array.from({ length: n }, (_, i) => Array.from({ length: n - i - 1 }, (_, k) => [i, i + k + 1] as const)).flat();
export const totalGames = (s: DuelSetup) => pairings(s.players.length).length * s.games;

/**
 * Game i (from 0): who plays White and Black, and which opening. The pairings take turns (A–B, A–C, B–C, A–B…),
 * so a long tournament stopped halfway is still fair; each pair of games of a pairing has its opening, colours swapped.
 */
export function gameAt(s: DuelSetup, i: number): { white: number; black: number; opening: { name: string; moves: string[] } } {
  const ps = pairings(s.players.length), [a, b] = ps[i % ps.length] ?? [0, 1], round = Math.floor(i / ps.length);
  const swap = round % 2 === 1, o = s.openings.length ? s.openings[Math.floor(round / 2) % s.openings.length] : undefined;
  return { white: swap ? b : a, black: swap ? a : b, opening: o ?? { name: '', moves: [] } };
}

/** n openings drawn at random, all different while there are enough. */
export function pickOpenings<T>(lines: readonly T[], n: number, rnd: () => number = Math.random): T[] {
  const pool = [...lines], out: T[] = [];
  for (let i = 0; i < n && pool.length; i++) out.push(...pool.splice(Math.floor(rnd() * pool.length), 1));
  return out;
}

/** Points of player p in a game (null if they did not play it). */
function pointsOf(g: DuelGame, p: number): number | null {
  if (g.white !== p && g.black !== p) return null;
  return g.score === '1/2-1/2' ? .5 : (g.score === '1-0') === (g.white === p) ? 1 : 0;
}
/** Elo difference for a share of points p (0–1). */
const eloOf = (p: number) => -400 * Math.log10(1 / p - 1);

export interface Standing {
  player: number; games: number; wins: number; draws: number; losses: number; points: number;
  /** Elo difference from the others' average, and the 95% margin; null when it cannot be told (no games, all won or all lost) */
  elo: number | null; margin: number | null;
}
/** The standings, best first (by points, then by games played fewer). */
export function standings(players: number, games: readonly DuelGame[]): Standing[] {
  return Array.from({ length: players }, (_, player): Standing => {
    const pts = games.map(g => pointsOf(g, player)).filter((x): x is number => x !== null);
    const n = pts.length, wins = pts.filter(x => x === 1).length, losses = pts.filter(x => x === 0).length, draws = n - wins - losses;
    const points = wins + draws / 2, p = n ? points / n : 0;
    if (!n || p <= 0 || p >= 1) return { player, games: n, wins, draws, losses, points, elo: null, margin: null };
    // The spread of one game's points around the mean, then of the mean.
    const sd = Math.sqrt((wins * (1 - p) ** 2 + draws * (.5 - p) ** 2 + losses * p ** 2) / n / n);
    const lo = Math.max(1e-6, p - 1.96 * sd), hi = Math.min(1 - 1e-6, p + 1.96 * sd);
    // All the same result (all draws): no spread to measure, no margin to tell.
    return { player, games: n, wins, draws, losses, points, elo: Math.round(eloOf(p)) + 0, margin: sd > 0 ? Math.round((eloOf(hi) - eloOf(lo)) / 2) : null };
  }).sort((a, b) => b.points - a.points || a.games - b.games || a.player - b.player);
}
