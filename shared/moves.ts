import { castlingSide, normalizeMove, type Position } from 'chessops/chess';
import type { Move } from 'chessops/types';
import { kingCastlesTo, makeSquare, makeUci, parseUci } from 'chessops/util';

/** UCI standard: arrocco come e1g1, non "re prende torre". */
export function stdUci(pos: Position, m: Move): string {
  const side = castlingSide(pos, m);
  return side && 'from' in m ? makeSquare(m.from) + makeSquare(kingCastlesTo(pos.turn, side)) : makeUci(m);
}
/** Accetta entrambe le scritture dell'arrocco; null se la mossa non è legale. */
export function legalUci(pos: Position, uci: string): string | null {
  const raw = parseUci(uci);
  if (!raw) return null;
  const m = normalizeMove(pos, raw);
  return pos.isLegal(m) ? stdUci(pos, m) : null;
}
