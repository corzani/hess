/**
 * Hints in the game against the computer, one step at a time: first the idea (a mate, material to win, a danger, or a quiet move),
 * then the piece to move (marked on the board), then the move (an arrow). From the engine's best line; nothing else is asked.
 */
import { parseFen } from 'chessops/fen';
import { parseSquare } from 'chessops/util';
import type { Role } from 'chessops/types';
import type { Rules } from '../../shared/games/types.ts';
import type { Score } from '../../shared/types.ts';
import { t } from '../../shared/i18n.ts';
import type { Key } from '../../shared/i18n/en.ts';
import { gain } from './explain.ts';

export type HintLevel = 1 | 2 | 3;
/** lines: what to say, one per step reached; mark: the square of the piece to move; arrow: the move. */
export interface HintView { lines: string[]; mark?: string; arrow?: string }

const PIECE: Record<Role, Key> = { pawn: 'THE_PAWN', knight: 'THE_KNIGHT', bishop: 'THE_BISHOP', rook: 'THE_ROOK', queen: 'THE_QUEEN', king: 'THE_KING' };
function roleAt(fen: string, sq: string): Role | undefined {
  const s = parseFen(fen), at = parseSquare(sq);
  return s.isOk && at !== undefined ? s.value.board.get(at)?.role : undefined;
}

/** chess: the rules are chessops' (standard and Fischer Random), so material and piece names can be read. */
export function hintView(r: Rules, chess: boolean, fen: string, pv: readonly string[], score: Score, level: HintLevel, show: (uci: string) => string): HintView {
  const [move] = pv;
  if (!move) return { lines: [] };
  // Scores are from White's point of view.
  const white = r.turn(fen) === 'white', mate = !('mate' in score) ? 0 : white ? score.mate : -score.mate;
  const won = chess ? gain(fen, pv) : null;
  const idea: string = mate > 0 ? t('HINT_MATE', { n: mate })
    : won?.piece ? t('HINT_WIN_MATERIAL')
    : mate < 0 ? t('HINT_LOST')
    : r.isCheck(fen) ? t('HINT_CHECK')
    : t('HINT_QUIET');
  const lines = [idea];
  if (level === 1) return { lines };
  const sq = r.squares(move), drop = move.includes('@');
  const role = chess && sq ? roleAt(fen, sq[0]) : undefined;
  lines.push(drop ? t('HINT_DROP') : role ? t('HINT_PIECE_NAMED', { piece: t(PIECE[role]) }) : t('HINT_PIECE'));
  const mark = drop ? sq?.[1] : sq?.[0];
  if (level === 2) return { lines, ...(mark ? { mark } : {}) };
  lines.push(t('HINT_MOVE', { move: show(move) }));
  return { lines, arrow: move };
}
