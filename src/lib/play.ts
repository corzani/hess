import type { EngineInfo, Opponent } from '../../shared/types.ts';
import type { Rules, Side } from '../../shared/games/index.ts';
import type { TreeNode } from './tree.ts';

export type { Side };
export interface Result { score: '1-0' | '0-1' | '1/2-1/2'; why: string }
/** A game against the computer. start: the position it started from, for the rematch. */
export interface Match { opponent: Opponent; label: string; side: Side; start: string; result: Result | null }

/** The Stockfish levels offered; null = full strength. */
export const SF_LEVELS = [1400, 1600, 1800, 2000, 2200, 2500, 2800, null] as const;

export function opponentLabel(o: Opponent, engines: EngineInfo[]): string {
  if (o.kind === 'maia') return `Maia ${o.elo}`;
  const name = engines.find(e => e.id === o.id)?.name ?? o.id;
  return o.elo ? `${name} (Elo ${o.elo})` : name;
}

const won = (winner: Side): Result['score'] => (winner === 'white' ? '1-0' : '0-1');

/**
 * Is the game over? The game's rules decide: for chess mate, stalemate, insufficient material,
 * threefold repetition and 50 moves.
 */
export function outcome(r: Rules, path: TreeNode[]): Result | null {
  const end = r.outcome(path.map(n => n.fen), path.slice(1).map(n => n.uci));
  return end && { score: end.winner ? won(end.winner) : '1/2-1/2', why: end.why };
}

export const resigned = (side: Side): Result => ({ score: won(side === 'white' ? 'black' : 'white'), why: 'YOU_RESIGNED' });

/** How it went, from the player's point of view. */
export function verdict(r: Result, side: Side): 'won' | 'lost' | 'draw' {
  if (r.score === '1/2-1/2') return 'draw';
  return (r.score === '1-0') === (side === 'white') ? 'won' : 'lost';
}

/** The user's last move in the line: the one "Take back" removes, with the reply that follows it. */
export function lastOwnMove(r: Rules, line: TreeNode[], side: Side): TreeNode | undefined {
  return line.findLast(n => n.parent && r.turn(n.parent.fen) === side);
}

export const pgnDate = (d = new Date()) => `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
