import { field } from '../fp.ts';
import { normalizeMove, type Position } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen, parseFen } from 'chessops/fen';
import { ChildNode, makePgn, makeVariant, Node as PgnNode, parsePgn, type PgnNodeData } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { defaultPosition, setupPosition } from 'chessops/variant';
import { chess, stdUci } from './chess.ts';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';
import { t } from '../i18n.ts';

/**
 * The Lichess chess variants. The rules are chessops' (the same as Lichess);
 * positions are written as Fairy-Stockfish writes them (pieces in hand in [ ], checks to give "3+3").
 */
export const LICHESS = ['crazyhouse', 'atomic', 'kingofthehill', '3check', 'horde', 'racingkings', 'antichess'] as const;
export type LichessId = (typeof LICHESS)[number];
export const isLichess = (id: string): id is LichessId => (LICHESS as readonly string[]).includes(id);

const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
/** Why it ended, when the variant's rule decides. */
const WHY: Record<LichessId, (pos: Position, winner: Side | undefined) => string> = {
  crazyhouse: () => 'GAME_OVER',
  atomic: () => 'KING_BLOWN_UP',
  kingofthehill: () => 'KING_IN_CENTRE',
  '3check': () => 'THIRD_CHECK',
  horde: () => 'HORDE_DESTROYED',
  racingkings: (_, w) => (w ? 'KING_ON_EIGHTH_RANK' : 'BOTH_KINGS_ON_EIGHTH_RANK'),
  antichess: () => 'GAVE_AWAY_ALL_PIECES',
};

function toRecord(n: PgnNode<PgnNodeData>): RecordNode[] {
  return n.children.map(c => ({ san: c.data.san, children: toRecord(c) }));
}

export function lichessRules(id: LichessId): Rules {
  const posOf = (fen: string): Position => setupPosition(id, parseFen(fen).unwrap()).unwrap();
  const start = makeFen(defaultPosition(id).toSetup());
  const end = (pos: Position): Ending | null => {
    const o = pos.outcome();
    if (!o) return null;
    const winner = o.winner ?? null;
    if (pos.isVariantEnd()) return { winner, why: WHY[id](pos, o.winner) };
    if (pos.isCheckmate()) return { winner, why: 'CHECKMATE' };
    if (pos.isStalemate()) return { winner, why: winner ? 'NO_LEGAL_MOVE' : 'STALEMATE' };
    return { winner: null, why: 'INSUFFICIENT_MATERIAL_TO_WIN' };
  };
  return {
    id,
    start,
    // As in chess, plus pieces in hand in [ ] and promoted pieces marked with ~.
    isFen: text => /^[\w/~[\]]+ [wb]( |$)/.test(text) && !text.includes('\n'),
    fen: text => makeFen(posOf(text).toSetup()),
    turn: fen => (fen.split(' ')[1] === 'b' ? 'black' : 'white'),
    ply(fen) { const p = posOf(fen); return (p.fullmoves - 1) * 2 + (p.turn === 'black' ? 1 : 0); },
    play(fen, uci) {
      const pos = posOf(fen), raw = parseUci(uci);
      if (!raw) return null;
      const m = normalizeMove(pos, raw);
      if (!pos.isLegal(m)) return null;
      const std = stdUci(pos, m), san = makeSanAndPlay(pos, m);
      // chessops writes "@d5" for a dropped pawn; Lichess and PGNs write "P@d5".
      return { uci: std, san: san.startsWith('@') ? 'P' + san : san, fen: makeFen(pos.toSetup()) };
    },
    dests: fen => chessgroundDests(posOf(fen)) as Map<string, string[]>,
    promotions(fen, from, to) {
      const pos = posOf(fen), sq = parseUci(from + to);
      const piece = sq && 'from' in sq ? pos.board.get(sq.from) : undefined;
      if (piece?.role !== 'pawn' || !(to[1] === '8' || to[1] === '1')) return [];
      // In antichess the king is not special: you can even promote to king.
      return id === 'antichess' ? ['q', 'n', 'r', 'b', 'k'] : ['q', 'n', 'r', 'b'];
    },
    // A dropped piece (P@e4) highlights only the arrival square.
    squares: uci => (/^[a-h][1-8][a-h][1-8]/.test(uci) ? [uci.slice(0, 2), uci.slice(2, 4)] : /^[PNBRQ]@[a-h][1-8]$/.test(uci) ? [uci.slice(2), uci.slice(2)] : null),
    isCheck: fen => posOf(fen).isCheck(),
    canMate: (fen, side) => !posOf(fen).hasInsufficientMaterial(side),
    ending: fen => end(posOf(fen)),
    outcome(fens) {
      const last = fens.at(-1)!, pos = posOf(last);
      const e = end(pos);
      if (e) return e;
      // Same position = everything equal except the two final counters (pieces in hand and checks to give included).
      const key = (f: string) => f.split(' ').slice(0, -2).join(' ');
      const k = key(last);
      if (fens.filter(f => key(f) === k).length >= 3) return { winner: null, why: 'THREEFOLD_REPETITION' };
      if (pos.halfmoves >= 100) return { winner: null, why: 'N50_MOVES_WITHOUT_CAPTURES_OR' };
      return null;
    },
    passTurn(fen) {
      const setup = parseFen(fen).unwrap();
      setup.turn = other(setup.turn);
      setup.epSquare = undefined;
      return makeFen(setup);
    },
    show: chess.show,
    fromSan(fen, san) {
      const pos = posOf(fen), m = parseSan(pos, san);
      return m ? stdUci(pos, m) : null;
    },
    // The variant is the one of the open game, whatever the header says.
    readGames: text => parsePgn(text).filter(g => g.moves.children.length || g.headers.has('FEN')).map((g): GameRecord => {
      let st: string | null = start;
      const f = g.headers.get('FEN');
      if (f) try { st = makeFen(posOf(f).toSetup()); } catch { st = null; }
      return { headers: g.headers, start: st, moves: toRecord(g.moves) };
    }),
    writeGame(g) {
      const moves = new PgnNode<PgnNodeData>();
      const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
        for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san, ...(c.comment ? { comments: [c.comment] } : {}) }); dst.children.push(n); copy(c.children, n); }
      };
      copy(g.moves, moves);
      const headers = new Map(g.headers);
      headers.set('Variant', makeVariant(id) ?? id);
      if (g.start && g.start !== start) { headers.set('SetUp', '1'); headers.set('FEN', g.start); }
      return makePgn({ headers, moves });
    },
  };
}

/** Pieces in hand (crazyhouse), per side: { white: { p: 2, n: 1 }, black: {} }. */
export function pocketsOf(fen: string): Record<Side, Partial<Record<'p' | 'n' | 'b' | 'r' | 'q', number>>> {
  const out: Record<Side, Partial<Record<'p' | 'n' | 'b' | 'r' | 'q', number>>> = { white: {}, black: {} };
  const m = /\[([^\]]*)\]/.exec(field(fen, 0));
  for (const c of m?.[1] ?? '') {
    const side: Side = c === c.toUpperCase() ? 'white' : 'black', r = c.toLowerCase() as 'p';
    if ('pnbrq'.includes(r)) out[side][r] = (out[side][r] ?? 0) + 1;
  }
  return out;
}
/** Checks each side still has to give (three-check); null if the position does not say. */
export function checksLeft(fen: string): Record<Side, number> | null {
  const m = /^(\d)\+(\d)$/.exec(fen.split(' ')[4] ?? '');
  return m ? { white: Number(m[1]), black: Number(m[2]) } : null;
}
