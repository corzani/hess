import type { Board, FairyStockfish } from 'ffish-es6';

/**
 * ffish: le regole di Fairy-Stockfish compilate in WebAssembly. Va caricato una volta, in modo diverso
 * nel browser e in Node (vedi src/lib/ffish.ts e host/node/ffish.ts); poi si usa in modo sincrono.
 */
let mod: FairyStockfish | null = null;
/** ffish prepara le varianti alla prima scacchiera creata: prima, validateFen e startingFen non le conoscono. */
export const setFfish = (m: FairyStockfish) => { new m.Board('chess').delete(); mod = m; };
export const ffishReady = () => !!mod;
export function ff(): FairyStockfish {
  if (!mod) throw new Error('le regole di questo gioco non sono ancora caricate');
  return mod;
}
/** Una scacchiera di ffish vive nella memoria del WebAssembly: va sempre liberata. */
export function withBoard<T>(variant: string, fen: string | undefined, f: (b: Board) => T): T {
  const b = fen === undefined ? new (ff().Board)(variant) : new (ff().Board)(variant, fen);
  try { return f(b); } finally { b.delete(); }
}
