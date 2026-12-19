import { makePgn, Node as PgnNode, ChildNode, type PgnNodeData } from 'chessops/pgn';
import { parseRawPgn } from './pgn.ts';
import { ff, withBoard } from './ffish.ts';
import type { Board } from 'ffish-es6';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';
import { t } from '../i18n.ts';

/**
 * Xiangqi with Fairy-Stockfish's rules (ffish). Squares from a1 to i10, Red at the bottom and moving first.
 * Moves between programs are written as Fairy-Stockfish writes them (h3e3); engines that count ranks from 0, like
 * Pikafish, are translated at the engine boundary.
 */
const V = 'xiangqi';
export const XIANGQI_START = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';
const MOVE = /^([a-i])(10|[1-9])([a-i])(10|[1-9])$/;
const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
const turnOf = (fen: string): Side => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

function valid(fen: string): string {
  const f = ff();
  // ffish also accepts boards with a wrong number of ranks: we count them ourselves.
  if (fen.split(' ')[0].split('/').length !== 10 || f.validateFen(fen, V) !== 1) throw new Error(t('INVALID_XIANGQI_POSITION'));
  return withBoard(V, fen, b => b.fen());
}
const legal = (b: Board) => (b.legalMoves() || '').split(' ').filter(Boolean);

/** End decided by the position alone. In xiangqi the side that cannot move loses, even without check. */
function positionEnd(b: Board, turn: Side): Ending | null {
  if (!legal(b).length) return { winner: other(turn), why: b.isCheck() ? 'CHECKMATE' : 'NO_LEGAL_MOVE_SIDE_TO_MOVE' };
  if (b.isInsufficientMaterial()) return { winner: null, why: 'INSUFFICIENT_MATERIAL_TO_MATE' };
  return null;
}

export const xiangqi: Rules = {
  id: 'xiangqi',
  start: XIANGQI_START,
  isFen: text => /^[\w/]+ [wb]( |$)/.test(text) && !text.includes('\n') && text.split(' ')[0].split('/').length === 10,
  fen: valid,
  turn: turnOf,
  ply(fen) {
    const f = fen.split(' '), full = Number(f[5]) || 1;
    return (full - 1) * 2 + (f[1] === 'b' ? 1 : 0);
  },
  play(fen, uci) {
    if (!MOVE.test(uci)) return null;
    return withBoard(V, fen, b => {
      if (!legal(b).includes(uci)) return null;
      const san = b.sanMove(uci);
      b.push(uci);
      return { uci, san, fen: b.fen() };
    });
  },
  dests(fen) {
    const out = new Map<string, string[]>();
    for (const m of withBoard(V, fen, legal)) {
      const [, ff1, fr, tf, tr] = MOVE.exec(m) ?? [];
      if (!ff1) continue;
      const from = ff1 + fr, list = out.get(from) ?? [];
      list.push(tf + tr); out.set(from, list);
    }
    return out;
  },
  promotions: () => [],
  squares(uci) { const m = MOVE.exec(uci); return m ? [m[1] + m[2], m[3] + m[4]] : null; },
  isCheck: fen => withBoard(V, fen, b => b.isCheck()),
  ending: fen => withBoard(V, fen, b => positionEnd(b, turnOf(fen))),
  outcome(fens, moves) {
    const last = fens.at(-1)!;
    return withBoard(V, fens[0], b => {
      if (moves.length) b.pushMoves(moves.join(' '));
      const end = positionEnd(b, turnOf(last));
      if (end || !b.isGameOver(true)) return end;
      const r = b.result(true);
      const winner: Side | null = r === '1-0' ? 'white' : r === '0-1' ? 'black' : null;
      // Repetitions: in xiangqi whoever repeats giving perpetual check loses; otherwise it is a draw.
      const key = (f: string) => f.split(' ').slice(0, 2).join(' ');
      const repeated = fens.filter(f => key(f) === key(last)).length >= 3;
      if (winner) return { winner, why: 'FORBIDDEN_REPETITION_PERPETUAL_CHECK_OR' };
      return { winner: null, why: repeated ? 'THREEFOLD_REPETITION' : 'TOO_MANY_MOVES_WITHOUT_CAPTURES' };
    });
  },
  passTurn: fen => fen.replace(/ ([wb]) /, (_, c) => (c === 'w' ? ' b ' : ' w ')),
  show: san => san,
  fromSan(fen, san) {
    const f = ff();
    for (const notation of [undefined, f.Notation.XIANGQI_WXF]) {
      const uci = withBoard(V, fen, b => (notation === undefined ? b.pushSan(san) : b.pushSan(san, notation)) ? b.moveStack().split(' ').at(-1)! : null);
      if (uci) return uci;
    }
    return null;
  },
  readGames: text => parseRawPgn(text).filter(g => g.moves.length || g.headers.has('FEN')).map(g => {
    let start: string | null = null;
    try { start = valid(g.headers.get('FEN') ?? XIANGQI_START); } catch { /* invalid FEN */ }
    return { headers: g.headers, start, moves: g.moves };
  }),
  writeGame(g) {
    const moves = new PgnNode<PgnNodeData>();
    const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
      for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c.children, n); }
    };
    copy(g.moves, moves);
    const headers = new Map(g.headers);
    headers.set('Variant', 'xiangqi');
    if (g.start && g.start !== XIANGQI_START) { headers.set('SetUp', '1'); headers.set('FEN', g.start); } else { headers.delete('SetUp'); headers.delete('FEN'); }
    return makePgn({ headers, moves });
  },
};
