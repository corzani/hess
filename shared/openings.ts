/**
 * Named chess openings (Lichess list, public domain): the name of a position, the theory moves
 * from there and the point where a game leaves the book. Positions are recognised by pieces, side to move and
 * castling rights, so transpositions count too.
 */
import { Chess, normalizeMove } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import DATA from './openings.json' with { type: 'json' };

export interface Opening { eco: string; name: string }
/** A theory move: where it leads (the position's name, or the nearest opening it leads to) and whether it already has a name. */
export interface TheoryMove { uci: string; opening: Opening; named: boolean }

const keyOf = (fen: string) => fen.split(' ').slice(0, 3).join(' ');

interface Book {
  named: Map<string, Opening & { len: number }>;
  /** per position: the book moves, with the position they lead to and the nearest opening they lead to */
  next: Map<string, Map<string, { key: string; to: Opening; rem: number; lines: number }>>;
}
let book: Book | null = null;
function load(): Book {
  if (book) return book;
  const named: Book['named'] = new Map(), next: Book['next'] = new Map();
  for (const [eco, name, line] of DATA as [string, string, string][]) {
    const pos = Chess.default(), ucis = line.split(' '), o = { eco, name };
    let key = keyOf(makeFen(pos.toSetup()));
    ucis.forEach((u, i) => {
      pos.play(normalizeMove(pos, parseUci(u)!));
      const to = keyOf(makeFen(pos.toSetup())), rem = ucis.length - i - 1;
      const kids = next.get(key) ?? next.set(key, new Map()).get(key)!, old = kids.get(u);
      if (!old || rem < old.rem) kids.set(u, { key: to, to: o, rem, lines: (old?.lines ?? 0) + 1 });
      else old.lines++;
      key = to;
    });
    // Several names for the same position (transpositions): the one with the shortest line wins, i.e. the most general.
    const old = named.get(key);
    if (!old || ucis.length < old.len) named.set(key, { ...o, len: ucis.length });
  }
  return (book = { named, next });
}
const plain = (o: Opening): Opening => ({ eco: o.eco, name: o.name });

/** The position's name, if it has one. */
export function openingAt(fen: string): Opening | null {
  const o = load().named.get(keyOf(fen));
  return o ? plain(o) : null;
}
/** The position is on a book line (named or on the way to a name). */
export const inBook = (fen: string) => { const b = load(), k = keyOf(fen); return b.named.has(k) || b.next.has(k); };

/** The move is in the book: from this position it is a theory move. */
export const isTheory = (fen: string, uci: string) => !!load().next.get(keyOf(fen))?.has(uci);
/** The move leading from `before` to `after` is the first one out of the book. */
export const leavesBook = (before: string, after: string) => inBook(before) && !inBook(after);

/** The theory moves from this position: first those with the most known lines behind them, the main ones. */
export function theory(fen: string): TheoryMove[] {
  const b = load();
  return [...b.next.get(keyOf(fen))?.entries() ?? []].sort((x, y) => y[1].lines - x[1].lines).map(([uci, c]) => {
    const n = b.named.get(c.key);
    return { uci, opening: plain(n ?? c.to), named: !!n };
  });
}

/** Along a game (the positions from first to last): the last named opening, and where it left the book. */
export function openingOfLine(fens: string[]): { opening: Opening | null; at: number; left: number } {
  let opening: Opening | null = null, at = -1, left = -1;
  fens.forEach((f, i) => {
    if (left >= 0) return;
    const o = openingAt(f);
    if (o) { opening = o; at = i; }
    else if (i > 0 && !inBook(f)) left = i;
  });
  return { opening, at, left };
}

/** The book's lines with min to max moves (plies), with their names: starting points for engine matches. */
export function bookLines(min: number, max: number): { name: string; moves: string[] }[] {
  return (DATA as [string, string, string][]).map(([, name, line]) => ({ name, moves: line.split(' ') })).filter(l => l.moves.length >= min && l.moves.length <= max);
}
