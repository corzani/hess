import type { Board, FairyStockfish } from 'ffish-es6';
import { t } from '../i18n.ts';

/**
 * ffish: Fairy-Stockfish's rules compiled to WebAssembly. Loaded once, differently
 * in the browser and in Node (see src/lib/ffish.ts and host/node/ffish.ts); then used synchronously.
 */
let mod: FairyStockfish | null = null;
/** ffish prepares the variants on the first board created: before that, validateFen and startingFen do not know them. */
export const setFfish = (m: FairyStockfish) => { new m.Board('chess').delete(); mod = m; };
export const ffishReady = () => !!mod;
export function ff(): FairyStockfish {
  if (!mod) throw new Error(t('RULES_OF_THIS_GAME_ARE'));
  return mod;
}
/** An ffish board lives in WebAssembly memory: it must always be freed. */
export function withBoard<T>(variant: string, fen: string | undefined, f: (b: Board) => T): T {
  const b = fen === undefined ? new (ff().Board)(variant) : new (ff().Board)(variant, fen);
  try { return f(b); } finally { b.delete(); }
}
