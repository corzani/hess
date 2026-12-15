import type { EngineInfo, Opponent } from '../../shared/types.ts';
import { posOf, type TreeNode } from './tree.ts';

export type Side = 'white' | 'black';
export interface Result { score: '1-0' | '0-1' | '1/2-1/2'; why: string }
/** Una partita contro il computer. start: la posizione da cui è partita, per la rivincita. */
export interface Match { opponent: Opponent; label: string; side: Side; start: string; result: Result | null }

/** I livelli di Stockfish proposti; null = piena forza. */
export const SF_LEVELS = [1400, 1600, 1800, 2000, 2200, 2500, 2800, null] as const;

export function opponentLabel(o: Opponent, engines: EngineInfo[]): string {
  if (o.kind === 'maia') return `Maia ${o.elo}`;
  const name = engines.find(e => e.id === o.id)?.name ?? o.id;
  return o.elo ? `${name} (Elo ${o.elo})` : name;
}

const won = (winner: Side): Result['score'] => (winner === 'white' ? '1-0' : '0-1');

/**
 * La partita è finita? Oltre a matto e stallo: materiale insufficiente, tripla ripetizione, 50 mosse.
 * Ripetizione e 50 mosse in torneo vanno richieste: qui si applicano da sole, come fanno i siti di gioco.
 */
export function outcome(path: TreeNode[]): Result | null {
  const last = path.at(-1)!, pos = posOf(last.fen);
  if (pos.isCheckmate()) return { score: won(pos.turn === 'white' ? 'black' : 'white'), why: 'Scacco matto' };
  if (pos.isStalemate()) return { score: '1/2-1/2', why: 'Stallo' };
  if (pos.isInsufficientMaterial()) return { score: '1/2-1/2', why: 'Materiale insufficiente per dare matto' };
  // Stessa posizione = stessi pezzi, stesso tratto, stessi arrocchi e stessa presa al varco.
  const key = (n: TreeNode) => n.fen.split(' ').slice(0, 4).join(' ');
  const k = key(last);
  if (path.filter(n => key(n) === k).length >= 3) return { score: '1/2-1/2', why: 'Tripla ripetizione' };
  if (pos.halfmoves >= 100) return { score: '1/2-1/2', why: '50 mosse senza catture né mosse di pedone' };
  return null;
}

export const resigned = (side: Side): Result => ({ score: won(side === 'white' ? 'black' : 'white'), why: 'Hai abbandonato' });

/** Com'è andata, dal punto di vista di chi gioca. */
export function verdict(r: Result, side: Side): 'won' | 'lost' | 'draw' {
  if (r.score === '1/2-1/2') return 'draw';
  return (r.score === '1-0') === (side === 'white') ? 'won' : 'lost';
}

/** L'ultima mossa giocata dall'utente nella linea: quella che "Annulla mossa" toglie, con la risposta che la segue. */
export function lastOwnMove(line: TreeNode[], side: Side): TreeNode | undefined {
  return line.findLast(n => n.parent && n.parent.fen.split(' ')[1] === side[0]);
}

export const pgnDate = (d = new Date()) => `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
