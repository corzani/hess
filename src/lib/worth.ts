import { at, defined } from '../../shared/fp.ts';
import type { Xray } from '../../shared/types.ts';
import { chess } from '../../shared/games/chess.ts';
import { nameOf } from './tree.ts';
import { attacks } from 'chessops/attacks';
import type { Position } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import type { Color, Role } from 'chessops/types';
import { makeSquare, opposite, parseSquare, squareFile, squareRank } from 'chessops/util';
import { num, t, type Key } from '../../shared/i18n.ts';

const NAME: Record<Role, [start: Key, name: Key]> = {
  pawn: ['PAWN_AT_START_OF_GAME', 'PAWN'], knight: ['KNIGHT_AT_START_OF_GAME', 'KNIGHT'], bishop: ['BISHOP_AT_START_OF_GAME', 'BISHOP'],
  rook: ['ROOK_AT_START_OF_GAME', 'ROOK'], queen: ['QUEEN_AT_START_OF_GAME', 'QUEEN'], king: ['KING_AT_START_OF_GAME', 'KING'],
};
const FIG: Record<Role, string> = { pawn: '', knight: '♘', bishop: '♗', rook: '♖', queen: '♕', king: '♔' };

export interface Worth {
  sq: string; v: number; role: Role; color: Color;
  /** the other squares, best first */
  others: [string, number][];
  /** what the same piece is worth here on an average square; missing if there are too few possible squares */
  typical?: number;
  tone: 'up' | 'mid' | 'down';
}

/** ▲▼ compare the piece with itself on an average square. Not with the textbook value: the net has its own scale, and the queen would always look poor. */
export function worths(pos: Position, x: Xray): Worth[] {
  return Object.entries(x.values).flatMap(([sq, v]): Worth[] => {
    const p = pos.board.get(parseSquare(sq)!);
    if (!p) return [];
    const others = Object.entries(x.there[sq] ?? {}).sort((a, b) => b[1] - a[1]), n = others.length;
    const typical = n >= 5 ? (at(others, (n - 1) >> 1)[1] + at(others, n >> 1)[1]) / 2 : undefined;
    const d = typical === undefined ? 0 : v - typical, enough = Math.abs(d) >= Math.max(.3, .12 * Math.abs(typical ?? 0));
    return [{ sq, v, role: p.role, color: p.color, others, ...defined({ typical }), tone: v < -.3 ? 'down' : !enough ? 'mid' : d > 0 ? 'up' : 'down' }];
  });
}

export interface Reason { title: string; verdict: string; /** the first is the starting point, the others add up to total */ parts: { label: string; v: number }[]; total: number; facts: string[] }

export const round = (n: number) => Math.round(n * 10) / 10 || 0;
const list = (a: string[]) => a.length > 1 ? t('LIST_AND_LAST', { list: a.slice(0, -1).join(', '), last: a.at(-1) ?? '' }) : a[0] ?? '';

/** Why a piece is worth that number: each item is the difference between two measured values, so the sum adds up by construction. */
export function explain(pos: Position, w: Worth, x: Pick<Xray, 'opening' | 'best' | 'without' | 'compared'>): Reason {
  const opening = x.opening[w.role] as number | undefined;
  const { typical, others } = w, [start, name] = NAME[w.role], n = others.length;
  const steps: [string, number][] = [];
  if (opening !== undefined) steps.push([t(start), opening]);
  if (typical !== undefined) steps.push([t(opening === undefined ? 'HERE_ON_AVERAGE_SQUARE' : 'POSITION_CHANGES'), typical], [t('IT_IS_ON_SQ_AND', { sq: w.sq }), w.v]);
  else steps.push([t(opening === undefined ? 'HERE' : 'POSITION_CHANGES'), w.v]);
  // Levels are rounded, not differences: so the written items really add up to the written total.
  const parts = steps.map(([label, v], i) => ({ label, v: round(round(v) - round(steps[i - 1]?.[1] ?? 0)) })).filter((p, i) => i === 0 || p.v !== 0);
  const verdict = w.v < -.3 ? t('IT_IS_IN_WAY_WITHOUT', { side: t(w.color === 'white' ? 'WHITE' : 'BLACK') })
    : t(!x.compared ? 'HOW_MUCH_SQUARE_MATTERS_CANNOT'
    : typical === undefined ? 'TOO_FEW_FREE_SQUARES_TO'
    : w.tone === 'up' ? 'IT_STANDS_BETTER_HERE_THAN' : w.tone === 'down' ? 'IT_STANDS_WORSE_HERE_THAN' : 'HERE_IT_WORKS_AS_WELL');
  const facts = boardFacts(pos, w), gone = x.without[w.sq];
  // The most concrete reason: what would happen if it vanished. Only captures and checks: a different quiet move explains nothing.
  if (gone) {
    const san = nameOf(chess, gone.fen, gone.move), who = t(pos.turn === 'white' ? 'WHITE' : 'BLACK');
    if (!/[x+#]/.test(san)) { /* nothing concrete to show */ }
    else if (gone.move !== x.best) facts.unshift(t('WITHOUT_IT_SIDE_WOULD_PLAY', { side: who, move: san }));
    else if (w.color !== pos.turn && opening !== undefined && w.v > opening + 1.5) facts.unshift(t('WITHOUT_IT_SIDE_S_MOVE', { side: who, move: san }));
  }
  if (typical !== undefined && w.role !== 'pawn') {
    const better = others.filter(([, v]) => v > w.v + .05).length, best = others.slice(0, 3).filter(([, v]) => v >= w.v + .3);
    facts.push(better === 0 ? t('FOR_NET_SQ_IS_ITS', { sq: w.sq }) : t('FOR_NET_SQ_IS_SQUARE', { sq: w.sq, k: better + 1, n: n + 1 }) + (best.length ? `; ${t('BETTER')} ${list(best.map(([q, v]) => `${q} (${num(v, 1)})`))}` : ''));
  }
  return { title: `${t(name)} ${w.sq}`, verdict, parts, total: round(w.v), facts };
}

/** The pieces without which there is mate: they have no value in pawns. */
export const vital = (x: Xray) => Object.entries(x.without).flatMap(([sq, w]) => w.mate === undefined ? [] : [{ sq, mate: w.mate }]);

/** Things seen on the board: true, but with no weight in pawns, because the net does not say how much each one counts. */
function boardFacts(pos: Position, w: Worth): string[] {
  const sq = parseSquare(w.sq)!, { board } = pos, out: string[] = [], file = squareFile(sq), rank = squareRank(sq);
  const own = board[w.color], foe = board[opposite(w.color)], white = w.color === 'white';
  const label = (s: number) => FIG[board.get(s)!.role] + makeSquare(s);
  const hitting = (side: SquareSet) => [...side].filter(s => s !== sq && attacks(board.get(s)!, s, board.occupied).has(sq)).map(label);
  if (w.role !== 'pawn') {
    let guarded = SquareSet.empty();
    for (const s of foe.intersect(board.pawn)) guarded = guarded.union(attacks(board.get(s)!, s, board.occupied));
    const reach = attacks({ role: w.role, color: w.color }, sq, board.occupied).diff(own), safe = reach.diff(guarded).size();
    const open = attacks({ role: w.role, color: w.color }, sq, SquareSet.empty()).size();
    out.push(t(reach.size() === 1 ? 'REACHES_N_SQUARE_OF_OPEN' : 'REACHES_N_SQUARES_OF_OPEN', { n: reach.size(), open }) + (safe < reach.size() ? t('N_NOT_GUARDED_BY_PAWNS', { n: safe }) : ''));
  }
  const att = hitting(foe), def = hitting(own);
  if (att.length) out.push(t('ATTACKED_BY_LIST', { list: list(att) }) + (def.length ? t('DEFENDED_BY_LIST', { list: list(def) }) : t('UNDEFENDED')));
  const pawnsOn = (side: SquareSet, f: number) => [...side.intersect(board.pawn)].filter(s => squareFile(s) === f);
  if (w.role === 'rook') {
    const mine = pawnsOn(own, file).length, theirs = pawnsOn(foe, file).length;
    out.push(t(!mine && !theirs ? 'OPEN_FILE' : !mine ? 'HALF_OPEN_FILE' : 'FILE_CLOSED_BY_ITS_OWN'));
  }
  if (w.role === 'bishop') {
    const same = [...own.intersect(board.pawn)].filter(s => (squareFile(s) + squareRank(s)) % 2 === (file + rank) % 2).length;
    if (same) out.push(t(same === 1 ? 'N_OWN_PAWN_ON_ITS' : 'N_OWN_PAWNS_ON_ITS', { n: same }));
    if (own.intersect(board.bishop).size() === 2) out.push(t('PART_OF_BISHOP_PAIR'));
  }
  if (w.role === 'pawn') {
    const ahead = (s: number) => white ? squareRank(s) > rank : squareRank(s) < rank;
    const near = [file - 1, file + 1];
    if (![file, ...near].some(f => pawnsOn(foe, f).some(ahead)) && !pawnsOn(own, file).some(ahead)) {
      const left = white ? 7 - rank : rank;
      out.push(t(left === 1 ? 'PASSED_ONE_SQUARE_FROM_PROMOTION' : 'PASSED_N_SQUARES_FROM_PROMOTION', { n: left }));
    }
    if (!near.some(f => pawnsOn(own, f).length)) out.push(t('ISOLATED_NO_FRIENDLY_PAWN_ON'));
    if (pawnsOn(own, file).length > 1) out.push(t('DOUBLED'));
  }
  return out;
}
