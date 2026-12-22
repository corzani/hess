import { chessSetCss, xiangqiSetCss, type ChessSet, type XiangqiSet } from './pieceSets';

/** The piece files (src/assets/pieces), as text, in the page's code: they become CSS only when chosen. */
const all = import.meta.glob<string>('../assets/pieces/*/*/*.svg', { query: '?raw', import: 'default', eager: true });

/** A set's files by name (wK.svg, red_king.svg…). */
export function filesOf(game: 'chess' | 'xiangqi', set: string): Record<string, string> {
  const dir = `../assets/pieces/${game}/${set}/`;
  return Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith(dir)).map(([k, v]) => [k.slice(dir.length), v]));
}

const added = new Set<string>();
function addCss(key: string, css: () => string) {
  if (added.has(key) || typeof document === 'undefined') return;
  added.add(key);
  const el = document.createElement('style');
  el.textContent = css();
  document.head.appendChild(el);
}
/** Adds the CSS of the chosen sets to the page, once each. */
export function usePieceCss(chess: ChessSet, xiangqi: XiangqiSet) {
  if (chess !== 'cburnett') addCss(`cs-${chess}`, () => chessSetCss(chess, filesOf('chess', chess)));
  if (xiangqi !== 'hess') addCss(`xs-${xiangqi}`, () => xiangqiSetCss(xiangqi, filesOf('xiangqi', xiangqi)));
}
