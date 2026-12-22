/**
 * Your profile, from the games played against the computer: results, an estimate of your strength from the opponents
 * that have a rating (Maia, Stockfish at limited strength), where in the game your mistakes come (once a game is reviewed),
 * and the openings that go best and worst. Kept in `chess-gui-games`, the most recent 500.
 */
import { parseFen } from 'chessops/fen';
import type { GameId } from '../../shared/games/index.ts';
import { isGame } from '../../shared/games/index.ts';
import type { Glyph } from './insight.ts';
import type { Side } from './play.ts';

export type Phase = 'opening' | 'middlegame' | 'endgame';
export const PHASES: readonly Phase[] = ['opening', 'middlegame', 'endgame'];
/** Mistakes per phase: inaccuracies, mistakes, blunders. */
export type Mistakes = Record<Phase, [number, number, number]>;
export interface Played {
  id: string; when: number; game: GameId; variant: string | null;
  opponent: string; /** the opponent's rating, if it has one */ elo: number | null;
  side: Side; outcome: 'won' | 'lost' | 'draw'; moves: number; hints: number;
  opening: string | null; pgn: string;
  /** after the review, your mistakes by phase */ mistakes: Mistakes | null;
}
export const KEEP = 500;

/** Adds a game (or replaces it, same id), most recent first, at most KEEP. */
export function archive(list: readonly Played[], g: Played): Played[] {
  return [g, ...list.filter(x => x.id !== g.id)].slice(0, KEEP);
}

/** The phase of a chess position: the first 12 moves are the opening; with little material left (13 points or less of pieces besides pawns and kings), the endgame. */
export function phaseOf(fen: string, ply: number): Phase {
  if (ply < 24) return 'opening';
  const s = parseFen(fen);
  if (!s.isOk) return 'middlegame';
  const b = s.value.board, pieces = b.queen.size() * 9 + b.rook.size() * 5 + (b.bishop.size() + b.knight.size()) * 3;
  return pieces <= 13 ? 'endgame' : 'middlegame';
}
/** Counts the mistakes of one side, by phase. moves: ply, glyph and the position before the move. */
export function mistakesOf(moves: readonly { ply: number; glyph?: Glyph | undefined; fen: string; side: Side }[], side: Side, chess: boolean): Mistakes {
  const out: Mistakes = { opening: [0, 0, 0], middlegame: [0, 0, 0], endgame: [0, 0, 0] };
  for (const m of moves) {
    if (m.side !== side || !m.glyph) continue;
    const ph = chess ? phaseOf(m.fen, m.ply - 1) : m.ply <= 24 ? 'opening' : 'middlegame';
    out[ph][m.glyph === '?!' ? 0 : m.glyph === '?' ? 1 : 2]++;
  }
  return out;
}

const SCORE = { won: 1, draw: .5, lost: 0 } as const;
/**
 * Performance rating against the opponents with a rating: their average plus 400 × (wins − losses) / games,
 * at most 800 away from the average. Null with fewer than 3 such games.
 */
export function strength(list: readonly Played[], game: GameId): { elo: number; games: number } | null {
  const rated = list.filter((g): g is Played & { elo: number } => g.game === game && g.elo !== null);
  if (rated.length < 3) return null;
  const avg = rated.reduce((s, g) => s + g.elo, 0) / rated.length;
  const diff = rated.reduce((s, g) => s + (g.outcome === 'won' ? 1 : g.outcome === 'lost' ? -1 : 0), 0);
  return { elo: Math.round(avg + Math.max(-800, Math.min(800, 400 * diff / rated.length))), games: rated.length };
}

export interface Summary {
  games: number; won: number; draw: number; lost: number; hints: number;
  strength: { elo: number; games: number } | null;
  /** mistakes and blunders per reviewed game, by phase; reviewed = how many games count */
  phases: { phase: Phase; perGame: number }[]; reviewed: number; worst: Phase | null;
  /** openings played at least twice, your score in %: worst first */
  openings: { name: string; games: number; score: number }[];
}
export function summary(list: readonly Played[], game: GameId): Summary {
  const mine = list.filter(g => g.game === game), count = (o: Played['outcome']) => mine.filter(g => g.outcome === o).length;
  const reviewed = mine.flatMap(g => (g.mistakes ? [g.mistakes] : []));
  const phases = PHASES.map(phase => ({ phase, perGame: reviewed.length ? reviewed.reduce((s, m) => s + m[phase][1] + m[phase][2], 0) / reviewed.length : 0 }));
  const top = [...phases].sort((a, b) => b.perGame - a.perGame)[0];
  const byName = new Map<string, Played[]>();
  for (const g of mine) if (g.opening) byName.set(g.opening, [...byName.get(g.opening) ?? [], g]);
  const openings = [...byName].filter(([, gs]) => gs.length >= 2)
    .map(([name, gs]) => ({ name, games: gs.length, score: Math.round(100 * gs.reduce((s, g) => s + SCORE[g.outcome], 0) / gs.length) }))
    .sort((a, b) => a.score - b.score || b.games - a.games);
  return {
    games: mine.length, won: count('won'), draw: count('draw'), lost: count('lost'), hints: mine.reduce((s, g) => s + g.hints, 0),
    strength: strength(list, game), phases, reviewed: reviewed.length, worst: reviewed.length && top && top.perGame > 0 ? top.phase : null, openings,
  };
}

const isTriple = (x: unknown): x is [number, number, number] => Array.isArray(x) && x.length === 3 && x.every(n => typeof n === 'number' && n >= 0);
/** The saved list, checked one game at a time: what is not right is left out. */
export function parsePlayed(x: unknown): Played[] {
  if (!Array.isArray(x)) return [];
  return x.filter((g): g is Played => {
    if (typeof g !== 'object' || g === null) return false;
    const o = g as Record<string, unknown>, m = o.mistakes as Record<string, unknown> | null;
    return typeof o.id === 'string' && typeof o.when === 'number' && typeof o.game === 'string' && isGame(o.game)
      && (o.variant === null || typeof o.variant === 'string') && typeof o.opponent === 'string' && (o.elo === null || typeof o.elo === 'number')
      && (o.side === 'white' || o.side === 'black') && (o.outcome === 'won' || o.outcome === 'lost' || o.outcome === 'draw')
      && typeof o.moves === 'number' && typeof o.hints === 'number' && (o.opening === null || typeof o.opening === 'string') && typeof o.pgn === 'string'
      && (m === null || (typeof m === 'object' && PHASES.every(p => isTriple(m[p]))));
  }).slice(0, KEEP);
}
