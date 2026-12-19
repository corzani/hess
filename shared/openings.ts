/**
 * Le aperture con nome degli scacchi (elenco di Lichess, pubblico dominio): il nome di una posizione, le mosse di teoria
 * che partono da lì e il punto in cui una partita esce dal libro. Le posizioni si riconoscono dai pezzi, dal tratto e
 * dagli arrocchi, così valgono anche le trasposizioni.
 */
import { Chess, normalizeMove } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import DATA from './openings.json' with { type: 'json' };

export interface Opening { eco: string; name: string }
/** Una mossa di teoria: dove porta (il nome della posizione, o dell'apertura più vicina a cui conduce) e se ha già un nome. */
export interface TheoryMove { uci: string; opening: Opening; named: boolean }

const keyOf = (fen: string) => fen.split(' ').slice(0, 3).join(' ');

interface Book {
  named: Map<string, Opening & { len: number }>;
  /** per posizione: le mosse del libro, con la posizione a cui portano e l'apertura più vicina a cui conducono */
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
    // Più nomi per la stessa posizione (trasposizioni): vale quello con la linea più corta, cioè il più generale.
    const old = named.get(key);
    if (!old || ucis.length < old.len) named.set(key, { ...o, len: ucis.length });
  }
  return (book = { named, next });
}
const plain = (o: Opening): Opening => ({ eco: o.eco, name: o.name });

/** Il nome della posizione, se ne ha uno. */
export function openingAt(fen: string): Opening | null {
  const o = load().named.get(keyOf(fen));
  return o ? plain(o) : null;
}
/** La posizione sta su una linea del libro (con nome o di passaggio verso un nome). */
export const inBook = (fen: string) => { const b = load(), k = keyOf(fen); return b.named.has(k) || b.next.has(k); };

/** Le mosse di teoria da questa posizione: prima quelle con più linee note dietro, che sono le principali. */
export function theory(fen: string): TheoryMove[] {
  const b = load();
  return [...b.next.get(keyOf(fen))?.entries() ?? []].sort((x, y) => y[1].lines - x[1].lines).map(([uci, c]) => {
    const n = b.named.get(c.key);
    return { uci, opening: plain(n ?? c.to), named: !!n };
  });
}

/** Lungo una partita (le posizioni dalla prima all'ultima): l'ultima apertura con nome, e dove si è usciti dal libro. */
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
