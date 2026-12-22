import cburnett from 'chessground/assets/chessground.cburnett.css?raw';
import { fairyDef, sizeOf, type Art, type FairyId } from '../../shared/games/fairy';
import { oldPiece } from './oldArt';
import { chessFile, fitSvg, type ChessSet } from './pieceSets';
import { filesOf } from './pieceFiles';

/**
 * Drawings for the Fairy-Stockfish variants: a checkered board of the right size and chess pieces
 * (the same as chessground's). New pieces are composed: the archbishop is a bishop with a little knight beside it,
 * because it moves as both; the few that resemble nothing are a token with the letter.
 */
const svg = (body: string, view: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">${body}</svg>`)}")`;

const NAMES: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
/** The drawing of a chess piece, as nested SVG (viewBox 0 0 45 45). */
const base = (() => {
  const out = new Map<string, string>();
  for (const [, role, color, data = ''] of cburnett.matchAll(/piece\.(\w+)\.(white|black)\s*\{\s*background-image:\s*url\('data:image\/svg\+xml;base64,([^']+)'\)/g)) {
    out.set(`${role}.${color}`, atob(data));
  }
  return out;
})();
/** A piece of the chosen set, placed inside another drawing; each set keeps its own viewBox. */
function nested(letter: string, white: boolean, x: number, y: number, size: number, set: ChessSet): string {
  const src = set === 'cburnett' ? base.get(`${NAMES[letter]}.${white ? 'white' : 'black'}`) ?? '' : fitSvg(filesOf('chess', set)[chessFile(letter, white)] ?? '');
  return src.replace(/<svg\b[^>]*>/, tag => {
    const view = /\sviewBox="([^"]*)"/.exec(tag)?.[1] ?? '0 0 45 45';
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="${view}">`;
  });
}

export function pieceSvg(art: Art, white: boolean, set: ChessSet = 'cburnett'): string {
  if (art.startsWith('@')) {
    const [fill, ink] = white ? ['#fff', '#000'] : ['#000', '#fff'];
    return svg(`<circle cx="22.5" cy="22.5" r="17" fill="${fill}" stroke="#000" stroke-width="1.5"/>`
      + `<text x="22.5" y="23.5" font-size="20" font-weight="700" font-family="Georgia,'DejaVu Serif',serif" text-anchor="middle" dominant-baseline="central" fill="${ink}">${art.slice(1)}</text>`, '0 0 45 45');
  }
  // Small, standing on the same base line: a piece that only steps where the big one slides.
  if (art.startsWith('-')) return svg(nested(art.slice(1), white, 7, 11, 31, set), '0 0 45 45');
  const [main = '', badge] = art.split('+');
  if (!badge) return svg(nested(main, white, 0, 0, 45, set), '0 0 45 45');
  // The main piece a bit smaller and moved left; the second one small at the bottom right.
  return svg(nested(main, white, -2, -1, 39, set) + nested(badge, white, 23, 22, 23, set), '0 0 45 45');
}

function boardSvg(files: number, ranks: number, flip: boolean): string {
  const out = [`<rect width="${files}" height="${ranks}" fill="#efe3c5"/>`];
  for (let y = 0; y < ranks; y++) for (let x = 0; x < files; x++) {
    // a1 is dark; flipping the board looks from the other side.
    const file = flip ? files - 1 - x : x, rank = flip ? y : ranks - 1 - y;
    if ((file + rank) % 2 === 0) out.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="#b58863"/>`);
  }
  return svg(out.join(''), `0 0 ${files} ${ranks}`);
}

/** CSS for a variant, valid inside a container with class `fy-<id>`. */
export function fairyCss(id: FairyId): string {
  const def = fairyDef(id), { files, ranks } = sizeOf(def.start), c = `.fy-${id}`;
  const rules = [
    `${c} cg-board { background: ${boardSvg(files, ranks, false)} center / 100% 100% no-repeat; }`,
    `${c} .cg-wrap.orientation-black cg-board { background-image: ${boardSvg(files, ranks, true)}; }`,
    `${c} cg-board square, ${c} .cg-wrap piece { width: calc(100% / ${files}); height: calc(100% / ${ranks}); }`,
    `${c} .cg-wrap piece { background-size: 100%; background-position: center; background-repeat: no-repeat; }`,
    // Coordinate: lettere in basso, numeri a destra.
    `${c} .cg-wrap coords { position: absolute; display: flex; pointer-events: none; font: 600 9px/1 sans-serif; color: #26332c; opacity: .75; z-index: 1; }`,
    `${c} .cg-wrap coords coord { flex: 1 1 0; display: flex; }`,
    `${c} .cg-wrap coords.bottom { left: 0; bottom: 1px; width: 100%; flex-flow: row; }`,
    `${c} .cg-wrap coords.bottom.black { flex-flow: row-reverse; }`,
    `${c} .cg-wrap coords.bottom coord { justify-content: flex-end; align-items: flex-end; padding-right: 2px; }`,
    `${c} .cg-wrap coords.side { left: 2px; top: 0; height: 100%; flex-flow: column-reverse; }`,
    `${c} .cg-wrap coords.side.black { flex-flow: column; }`,
    `${c} .cg-wrap coords.side coord { align-items: flex-start; padding-top: 2px; }`,
  ];
  if (def.hand) rules.push(
    // Pieces in hand: a row of boxes, the count at the bottom right; missing ones barely sketched.
    `${c} .pocket { display: flex; justify-content: center; width: 100%; height: 100%; }`,
    `${c} .pocket square { position: relative; flex: 0 0 calc(100% / ${Math.max(files, def.hand.length)}); height: 100%; }`,
    `${c} .pocket piece { position: absolute; inset: 0; width: 100%; height: 100%; cursor: pointer; }`,
    `${c} .pocket piece[data-nb="0"] { opacity: .18; cursor: default; }`,
    `${c} .pocket piece:not([data-nb="0"]):not([data-nb="1"])::after { content: attr(data-nb); position: absolute; right: 2%; bottom: 2%; min-width: 1.3em; padding: 0 2px; border-radius: 8px; background: var(--accent); color: #fff; font: 700 11px/1.3 sans-serif; text-align: center; }`,
    `${c} .pocket square.selected-square { background: rgb(20 85 30 / .3); border-radius: 6px; }`,
  );
  for (const [letter, [name, art]] of Object.entries(def.pieces)) {
    for (const color of ['white', 'black'] as const) {
      const white = color === 'white', sel = `piece.${letter}-piece.${color}`;
      const old = def.look ? oldPiece(def.look, name, white) : null;
      // The traditional set by default; Western pieces inside an element with class `west`.
      rules.push(`${c} ${sel} { background-image: ${old ? svg(old, '0 0 45 45') : pieceSvg(art, white)}; }`);
      if (old) rules.push(`.west ${c} ${sel} { background-image: ${pieceSvg(art, white)}; }`);
    }
  }
  return rules.join('\n');
}

/**
 * The variant's pieces in another chess set, inside an element with class `cs-<set>`; tokens stay as they are.
 * The old and Asian games use it only with Western pieces (class `west` too).
 */
export function fairySetCss(id: FairyId, set: ChessSet): string {
  const def = fairyDef(id), c = `.fy-${id}`, scope = def.look ? `.cs-${set}.west` : `.cs-${set}`, rules: string[] = [];
  for (const [letter, [, art]] of Object.entries(def.pieces)) {
    if (art.startsWith('@')) continue;
    for (const color of ['white', 'black'] as const) rules.push(`${scope} ${c} piece.${letter}-piece.${color} { background-image: ${pieceSvg(art, color === 'white', set)}; }`);
  }
  return rules.join('\n');
}

const added = new Set<string>();
function addCss(key: string, css: () => string) {
  if (added.has(key) || typeof document === 'undefined') return;
  added.add(key);
  const el = document.createElement('style');
  el.textContent = css();
  document.head.appendChild(el);
}
/** Adds the variant's CSS to the page, once; with a chess set other than the default, that set's too. */
export function useFairyCss(id: FairyId, set: ChessSet = 'cburnett') {
  addCss(id, () => fairyCss(id));
  if (set !== 'cburnett') addCss(`${id}.${set}`, () => fairySetCss(id, set));
}
