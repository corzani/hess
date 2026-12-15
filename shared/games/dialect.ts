/**
 * Come parla un motore, se non come l'app. Si applica alle righe in entrata e in uscita del processo,
 * così analisi, domande brevi e avversario non devono saperne nulla.
 *  - variant: il motore conosce più giochi (Fairy-Stockfish): gli si dice quale con UCI_Variant;
 *  - ranksFromZero: per lo xiangqi Pikafish conta le traverse da 0 (a0–i9); l'app, come Fairy-Stockfish, da 1.
 */
export interface Dialect { variant?: string; ranksFromZero?: boolean }

const MOVE = /^[a-p]\d{1,2}[a-p]\d{1,2}[a-z+]?$/;
const shift = (uci: string, by: number) => uci.replace(/\d+/g, n => String(Number(n) + by));
/** Le mosse dopo una parola chiave, finché sono mosse. */
function mapAfter(words: string[], key: string, f: (m: string) => string) {
  let i = words.indexOf(key);
  if (i < 0) return;
  while (++i < words.length && MOVE.test(words[i])) words[i] = f(words[i]);
}

/** Riga che l'app manda al motore. */
export function toEngine(d: Dialect | undefined, line: string): string {
  if (!d?.ranksFromZero) return line;
  return line.split('\n').map(l => {
    if (!l.startsWith('position ') && !l.startsWith('go ')) return l;
    const w = l.split(' ');
    mapAfter(w, 'moves', m => shift(m, -1)); mapAfter(w, 'searchmoves', m => shift(m, -1));
    return w.join(' ');
  }).join('\n');
}

/** Riga che il motore manda all'app. */
export function fromEngine(d: Dialect | undefined, line: string): string {
  if (!d?.ranksFromZero || !(line.startsWith('info ') || line.startsWith('bestmove '))) return line;
  const w = line.split(' ');
  for (const k of ['pv', 'currmove', 'refutation', 'bestmove', 'ponder']) mapAfter(w, k, m => shift(m, 1));
  return w.join(' ');
}
