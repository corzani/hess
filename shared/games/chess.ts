import { castlingSide, Chess, normalizeMove, type Position } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen';
import { ChildNode, makePgn, Node as PgnNode, parsePgn, startingPosition, type PgnNodeData } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import type { Move } from 'chessops/types';
import { kingCastlesTo, makeSquare, makeUci, parseUci } from 'chessops/util';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';
import { t } from '../i18n.ts';

/** chessops position; throws if the FEN is not valid. */
export function posOf(fen: string): Position { return Chess.fromSetup(parseFen(fen).unwrap()).unwrap(); }

/**
 * Fischer Random (Chess960) position: someone can still castle, but king or rook are not on their usual squares
 * (e1/e8, corners). There castling is written "king takes rook", because "king goes to g1" can be ambiguous.
 */
export function is960(pos: Position): boolean {
  for (const rook of pos.castles.castlingRights) {
    const back = rook < 8 ? 0 : 56;
    if (rook !== back && rook !== back + 7) return true;
    if (pos.board.kingOf(back === 0 ? 'white' : 'black') !== back + 4) return true;
  }
  return false;
}

/** The app's UCI: castling as e1g1 in normal chess, "king takes rook" (e1h1, b1a1…) in 960 positions. */
export function stdUci(pos: Position, m: Move): string {
  const side = castlingSide(pos, m);
  return side && 'from' in m && !is960(pos) ? makeSquare(m.from) + makeSquare(kingCastlesTo(pos.turn, side)) : makeUci(m);
}

/** Starting position of Fischer Random number n (0–959, Scharnagl numbering; 518 is the normal one). */
export function chess960Start(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 959) throw new Error(t('FISCHER_RANDOM_NUMBER_GOES_FROM'));
  const row: (string | null)[] = Array(8).fill(null);
  const free = () => row.flatMap((c, i) => (c ? [] : [i]));
  let k = n;
  row[(k % 4) * 2 + 1] = 'b'; k = Math.floor(k / 4);
  row[(k % 4) * 2] = 'b'; k = Math.floor(k / 4);
  row[free()[k % 6]] = 'q'; k = Math.floor(k / 6);
  const KNIGHTS = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]][k];
  const f = free(); row[f[KNIGHTS[0]]] = 'n'; row[f[KNIGHTS[1]]] = 'n';
  const [a, b, c] = free(); row[a] = 'r'; row[b] = 'k'; row[c] = 'r';
  const black = row.join('');
  return `${black}/pppppppp/8/8/8/8/PPPPPPPP/${black.toUpperCase()} w KQkq - 0 1`;
}
/** A random Fischer Random number, except 518 (that would be normal chess). */
export function random960(rnd = Math.random): number { const n = Math.floor(rnd() * 959); return n >= 518 ? n + 1 : n; }
/** The Fischer Random number of a starting position; null if it is not one. */
export function chess960Number(fen: string): number | null {
  const w = fen.split(' ');
  if (!/^[rnbqk]{8}\/p{8}\/8\/8\/8\/8\/P{8}\/[RNBQK]{8}$/.test(w[0]) || w[1] !== 'w') return null;
  for (let n = 0; n < 960; n++) if (chess960Start(n).split(' ')[0] === w[0]) return n;
  return null;
}

/** The app's moves → as an engine with UCI_Chess960 on wants them: castling always "king takes rook". */
export function movesFor960(fen: string, moves: string[]): string[] {
  const pos = posOf(fen), out: string[] = [];
  for (const u of moves) {
    const raw = parseUci(u), m = raw && normalizeMove(pos, raw);
    if (!m || !pos.isLegal(m)) return [...out, ...moves.slice(out.length)];
    out.push(makeUci(m)); pos.play(m);
  }
  return out;
}
/** Moves of an engine with UCI_Chess960 on → as the app writes them, starting from `fen`. Stops at the first illegal one. */
export function movesFrom960(fen: string, moves: string[]): string[] {
  const pos = posOf(fen), out: string[] = [];
  for (const u of moves) {
    const raw = parseUci(u), m = raw && normalizeMove(pos, raw);
    if (!m || !pos.isLegal(m)) return [...out, ...moves.slice(out.length)];
    out.push(stdUci(pos, m)); pos.play(m);
  }
  return out;
}
/** The position after the moves. */
export function fenAfter(fen: string, moves: string[]): string {
  const pos = posOf(fen);
  for (const u of moves) { const raw = parseUci(u), m = raw && normalizeMove(pos, raw); if (!m || !pos.isLegal(m)) break; pos.play(m); }
  return makeFen(pos.toSetup());
}
/** Accepts both ways of writing castling; null if the move is not legal. */
export function legalUci(pos: Position, uci: string): string | null {
  const raw = parseUci(uci);
  if (!raw) return null;
  const m = normalizeMove(pos, raw);
  return pos.isLegal(m) ? stdUci(pos, m) : null;
}

const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
const FIG: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };

function positionEnd(pos: Position): Ending | null {
  if (pos.isCheckmate()) return { winner: other(pos.turn), why: 'CHECKMATE' };
  if (pos.isStalemate()) return { winner: null, why: 'STALEMATE' };
  if (pos.isInsufficientMaterial()) return { winner: null, why: 'INSUFFICIENT_MATERIAL_TO_MATE' };
  return null;
}

function toRecord(n: PgnNode<PgnNodeData>): RecordNode[] {
  return n.children.map(c => ({ san: c.data.san, children: toRecord(c) }));
}

export const chess: Rules = {
  id: 'chess',
  start: INITIAL_FEN,
  isFen: text => /^[\w/]+ [wb]( |$)/.test(text) && !text.includes('\n'),
  fen: text => makeFen(posOf(text).toSetup()),
  turn: fen => (fen.split(' ')[1] === 'b' ? 'black' : 'white'),
  ply(fen) { const p = posOf(fen); return (p.fullmoves - 1) * 2 + (p.turn === 'black' ? 1 : 0); },
  play(fen, uci) {
    const pos = posOf(fen), raw = parseUci(uci);
    if (!raw) return null;
    const m = normalizeMove(pos, raw);
    if (!pos.isLegal(m)) return null;
    const std = stdUci(pos, m), san = makeSanAndPlay(pos, m);
    return { uci: std, san, fen: makeFen(pos.toSetup()) };
  },
  // In 960 the king is moved onto the rook: the squares "g1/c1" would be ambiguous.
  dests: fen => { const pos = posOf(fen); return chessgroundDests(pos, { chess960: is960(pos) }) as Map<string, string[]>; },
  promotions(fen, from, to) {
    const pos = posOf(fen), sq = parseUci(from + to);
    const piece = sq && 'from' in sq ? pos.board.get(sq.from) : undefined;
    return piece?.role === 'pawn' && (to[1] === '8' || to[1] === '1') ? ['q', 'n', 'r', 'b'] : [];
  },
  squares: uci => (/^[a-h][1-8][a-h][1-8]/.test(uci) ? [uci.slice(0, 2), uci.slice(2, 4)] : null),
  isCheck: fen => posOf(fen).isCheck(),
  ending: fen => positionEnd(posOf(fen)),
  outcome(fens) {
    const last = fens.at(-1)!, pos = posOf(last);
    const end = positionEnd(pos);
    if (end) return end;
    // Same position = same pieces, same side to move, same castling rights and same en passant.
    // In tournaments repetition and the 50 moves must be claimed: here they apply by themselves, as on playing sites.
    const key = (f: string) => f.split(' ').slice(0, 4).join(' ');
    const k = key(last);
    if (fens.filter(f => key(f) === k).length >= 3) return { winner: null, why: 'THREEFOLD_REPETITION' };
    if (pos.halfmoves >= 100) return { winner: null, why: 'N50_MOVES_WITHOUT_CAPTURES_OR' };
    return null;
  },
  passTurn: fen => fen.replace(/ ([wb]) /, (_, c) => (c === 'w' ? ' b ' : ' w ')).replace(/ [a-h][36] /, ' - '),
  /** Figurines instead of letters: readable in any language. */
  show: san => san.replace(/[KQRBN]/g, c => FIG[c]),
  fromSan(fen, san) {
    const pos = posOf(fen), m = parseSan(pos, san);
    return m ? stdUci(pos, m) : null;
  },
  readGames: text => parsePgn(text).filter(g => g.moves.children.length || g.headers.has('FEN')).map(g => {
    let start: string | null = null;
    try { start = makeFen(startingPosition(g.headers).unwrap().toSetup()); } catch { /* invalid FEN */ }
    return { headers: g.headers, start, moves: toRecord(g.moves) };
  }),
  writeGame(g) {
    const moves = new PgnNode<PgnNodeData>();
    const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
      for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c.children, n); }
    };
    copy(g.moves, moves);
    const headers = new Map(g.headers);
    if (g.start && g.start !== INITIAL_FEN) { headers.set('SetUp', '1'); headers.set('FEN', g.start); }
    if (g.start && is960(posOf(g.start))) headers.set('Variant', 'Chess960');
    return makePgn({ headers, moves });
  },
};

