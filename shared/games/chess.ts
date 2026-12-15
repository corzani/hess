import { castlingSide, Chess, normalizeMove, type Position } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen';
import { ChildNode, makePgn, Node as PgnNode, parsePgn, startingPosition, type PgnNodeData } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import type { Move } from 'chessops/types';
import { kingCastlesTo, makeSquare, makeUci, parseUci } from 'chessops/util';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';

/** Posizione di chessops; eccezione se la FEN non è valida. */
export function posOf(fen: string): Position { return Chess.fromSetup(parseFen(fen).unwrap()).unwrap(); }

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

const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
const FIG: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };

function positionEnd(pos: Position): Ending | null {
  if (pos.isCheckmate()) return { winner: other(pos.turn), why: 'Scacco matto' };
  if (pos.isStalemate()) return { winner: null, why: 'Stallo' };
  if (pos.isInsufficientMaterial()) return { winner: null, why: 'Materiale insufficiente per dare matto' };
  return null;
}

function toRecord(n: PgnNode<PgnNodeData>): RecordNode[] {
  return n.children.map(c => ({ san: c.data.san, children: toRecord(c) }));
}

export const chess: Rules = {
  id: 'chess',
  start: INITIAL_FEN,
  isFen: t => /^[\w/]+ [wb]( |$)/.test(t) && !t.includes('\n'),
  fen: t => makeFen(posOf(t).toSetup()),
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
  dests: fen => chessgroundDests(posOf(fen)) as Map<string, string[]>,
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
    // Stessa posizione = stessi pezzi, stesso tratto, stessi arrocchi e stessa presa al varco.
    // Ripetizione e 50 mosse in torneo vanno richieste: qui si applicano da sole, come fanno i siti di gioco.
    const key = (f: string) => f.split(' ').slice(0, 4).join(' ');
    const k = key(last);
    if (fens.filter(f => key(f) === k).length >= 3) return { winner: null, why: 'Tripla ripetizione' };
    if (pos.halfmoves >= 100) return { winner: null, why: '50 mosse senza catture né mosse di pedone' };
    return null;
  },
  passTurn: fen => fen.replace(/ ([wb]) /, (_, c) => (c === 'w' ? ' b ' : ' w ')).replace(/ [a-h][36] /, ' - '),
  /** Figurine al posto delle lettere: si leggono in qualunque lingua. */
  show: san => san.replace(/[KQRBN]/g, c => FIG[c]),
  fromSan(fen, san) {
    const pos = posOf(fen), m = parseSan(pos, san);
    return m ? stdUci(pos, m) : null;
  },
  readGames: text => parsePgn(text).filter(g => g.moves.children.length || g.headers.has('FEN')).map(g => {
    let start: string | null = null;
    try { start = makeFen(startingPosition(g.headers).unwrap().toSetup()); } catch { /* FEN non valida */ }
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
    return makePgn({ headers, moves });
  },
};

