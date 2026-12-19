import { t } from '../i18n.ts';
/**
 * Shogi: the app writes positions and moves as Fairy-Stockfish does (FEN with pieces in hand in brackets, squares a1 to i9
 * seen from Sente, drops "P@e5"). USI engines (YaneuraOu and similar) and files use SFEN and squares
 * "7g7f" / "P*5e" instead: here are the conversions, with no need for the rules.
 *
 * Squares: Fairy-Stockfish's file a is shogi's 9, rank 1 (on Sente's side) is "i".
 */
const FILES = 'abcdefghi';
const USI_RANKS = 'ihgfedcba';

export const squareToUsi = (sq: string) => `${9 - FILES.indexOf(sq.charAt(0))}${USI_RANKS.charAt(Number(sq.slice(1)) - 1)}`;
export const squareFromUsi = (sq: string) => `${FILES.charAt(9 - Number(sq.charAt(0)))}${USI_RANKS.indexOf(sq.charAt(1)) + 1}`;

const FAIRY_MOVE = /^(?:([A-Z])@|([a-i][1-9]))([a-i][1-9])(\+?)$/;
const USI_MOVE = /^(?:([A-Z])\*|([1-9][a-i]))([1-9][a-i])(\+?)$/;

/** "c3c4" → "7g7f", "b2h8+" → "8h2b+", "P@e5" → "P*5e". Other text stays as it is. */
export function moveToUsi(m: string): string {
  const [, drop, from = '', to = '', promo = ''] = FAIRY_MOVE.exec(m) ?? [];
  if (!to) return m;
  return (drop ? `${drop}*` : squareToUsi(from)) + squareToUsi(to) + promo;
}
export function moveFromUsi(m: string): string {
  const [, drop, from = '', to = '', promo = ''] = USI_MOVE.exec(m) ?? [];
  if (!to) return m;
  return (drop ? `${drop}@` : squareFromUsi(from)) + squareFromUsi(to) + promo;
}

const HAND_ORDER = 'RBGSNLPrbgsnlp';

/** Fairy-Stockfish FEN → SFEN. Turn "w" (who moves first) is SFEN's "b" (Sente). */
export function fenToSfen(fen: string): string {
  const [placement = '', turn = 'w', , , , full = '1'] = fen.trim().split(/\s+/);
  const m = /^([^[]*)(?:\[([^\]]*)\])?$/.exec(placement);
  if (!m) throw new Error(t('INVALID_POSITION'));
  const [, board = '', pockets = ''] = m;
  const count = new Map<string, number>();
  for (const c of pockets.replace(/-/g, '')) count.set(c, (count.get(c) ?? 0) + 1);
  const hand = [...HAND_ORDER].flatMap(c => { const n = count.get(c) ?? 0; return n ? [(n > 1 ? n : '') + c] : []; }).join('') || '-';
  // Fairy-Stockfish counts full moves (two plies); SFEN counts plies, from 1.
  const ply = (Math.max(1, Number(full) || 1) - 1) * 2 + (turn === 'b' ? 1 : 0) + 1;
  return `${board} ${turn === 'b' ? 'w' : 'b'} ${hand} ${ply}`;
}

/** SFEN → Fairy-Stockfish FEN. */
export function sfenFromText(sfen: string): string {
  const [board, turn, hand = '-', ply = '1'] = sfen.trim().replace(/^(position\s+)?sfen\s+/, '').split(/\s+/);
  if (!board || !/^[bw]$/.test(turn ?? '')) throw new Error(t('INVALID_SFEN'));
  let pockets = '';
  if (hand !== '-') {
    for (const [, n, c = ''] of hand.matchAll(/(\d*)([A-Za-z])/g)) pockets += c.repeat(Number(n || 1));
  }
  const n = Math.max(1, Number(ply) || 1), black = turn === 'w';
  const full = Math.floor((n - 1 - (black ? 1 : 0)) / 2) + 1;
  return `${board}[${pockets}] ${black ? 'b' : 'w'} - - 0 ${Math.max(1, full)}`;
}

/** Does it look like an SFEN (with or without "sfen" in front)? */
export const isSfen = (t: string) => /^(position\s+)?(sfen\s+)?[1-9+a-zA-Z]+(\/[1-9+a-zA-Z]+){8}\s+[bw]\s+(-|(\d*[RBGSNLPrbgsnlp])+)(\s+\d+)?$/.test(t.trim());
