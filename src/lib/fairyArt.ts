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
  // A plain stone (Reversi, Ataxx, Clobber…), with a little shine.
  if (art === 'o') return svg(`<circle cx="22.5" cy="22.5" r="18" fill="${white ? '#f4f4f0' : '#1b1b1b'}" stroke="${white ? '#555' : '#000'}" stroke-width="1.5"/>`
    + `<ellipse cx="17" cy="16" rx="6" ry="4" fill="#fff" opacity="${white ? .7 : .18}"/>`, '0 0 45 45');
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

/** The duck of duck chess: yellow, looking to the right. */
export const DUCK = svg('<ellipse cx="21" cy="30" rx="15" ry="9.5" fill="#f5c518" stroke="#8a6d00" stroke-width="1.5"/><circle cx="29" cy="16" r="8" fill="#f5c518" stroke="#8a6d00" stroke-width="1.5"/>'
  + '<path d="M36 15 L43 17 L36 19 Z" fill="#f08a00" stroke="#a65500" stroke-width="1"/><circle cx="31" cy="14" r="1.5" fill="#000"/><path d="M12 28 Q20 34 28 27" fill="none" stroke="#8a6d00" stroke-width="1.5"/>', '0 0 45 45');
/** A burnt square (the Amazons' arrows, isolation, joust): dark, with ashes. */
export const BURNT = svg('<rect x="2" y="2" width="41" height="41" rx="5" fill="#3a2a22"/><circle cx="14" cy="15" r="3" fill="#6b4c3b"/><circle cx="30" cy="27" r="4" fill="#6b4c3b"/><circle cx="17" cy="32" r="2" fill="#6b4c3b"/>', '0 0 45 45');
/** A wall square: a stone block that fills the square. */
export const WALL = svg('<rect x="1" y="1" width="43" height="43" rx="4" fill="#5d6166"/><path d="M1 16h43M1 30h43M15 1v15M30 16v14M15 30v14" stroke="#3f4347" stroke-width="2"/>', '0 0 45 45');

/** Reversi: a green cloth with dark lines. */
function greenSvg(files: number, ranks: number): string {
  const out: string[] = [];
  for (let i = 1; i < files; i++) out.push(`<line x1="${i}" y1="0" x2="${i}" y2="${ranks}"/>`);
  for (let i = 1; i < ranks; i++) out.push(`<line x1="0" y1="${i}" x2="${files}" y2="${i}"/>`);
  return svg(`<rect width="${files}" height="${ranks}" fill="#2e7d4f"/><g stroke="#174a2d" stroke-width=".04">${out.join('')}</g>`, `0 0 ${files} ${ranks}`);
}

/** Shogi style: a wooden board with lines, no colours. */
function woodSvg(files: number, ranks: number): string {
  const out: string[] = [];
  for (let i = 1; i < files; i++) out.push(`<line x1="${i}" y1="0" x2="${i}" y2="${ranks}"/>`);
  for (let i = 1; i < ranks; i++) out.push(`<line x1="0" y1="${i}" x2="${files}" y2="${i}"/>`);
  return svg(`<rect width="${files}" height="${ranks}" fill="#e6c07b"/><rect width="${files}" height="${ranks}" fill="none" stroke="#3b2a14" stroke-width=".06"/><g stroke="#3b2a14" stroke-width=".025">${out.join('')}</g>`, `0 0 ${files} ${ranks}`);
}

/** A shogi-style wedge with its character; promoted pieces in red, the opponent's turned round. */
export function wedgeSvg(ch: string, red: boolean, flip: boolean): string {
  const ink = red ? '#b3261e' : '#1c1c1c', size = ch.length > 1 ? 30 : 42;
  const body = '<path d="M50 9 L81 21 L88 92 L12 92 L19 21 Z" fill="#f3d9a4" stroke="#7a5a2b" stroke-width="2.5" stroke-linejoin="round"/>'
    + `<text x="50" y="58" font-size="${size}" text-anchor="middle" dominant-baseline="central" fill="${ink}" `
    + `font-family="'Noto Serif CJK JP','Noto Sans CJK JP','Source Han Serif','Yu Mincho','Hiragino Mincho ProN','MS Mincho',serif" font-weight="700">${ch}</text>`;
  return svg(flip ? `<g transform="rotate(180 50 50)">${body}</g>` : body, '0 0 100 100');
}

/** Xiangqi style: lines through the middle of the squares (pieces stand on the points), palaces with their diagonals, the river. */
function pointsSvg(files: number, ranks: number, kind: 'xiangqi' | 'janggi' | 'minixiangqi'): string {
  const line = (x1: number, y1: number, x2: number, y2: number) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  const out: string[] = [], river = kind === 'xiangqi', mid = ranks / 2;
  for (let y = 0; y < ranks; y++) out.push(line(.5, y + .5, files - .5, y + .5));
  for (let x = 0; x < files; x++) {
    if (river && x > 0 && x < files - 1) out.push(line(x + .5, .5, x + .5, mid - .5), line(x + .5, mid + .5, x + .5, ranks - .5));
    else out.push(line(x + .5, .5, x + .5, ranks - .5));
  }
  // The palaces: three points wide in the middle, the first three ranks of each side.
  const px = (files - 3) / 2 + .5;
  for (const y of [.5, ranks - 2.5]) out.push(line(px, y, px + 2, y + 2), line(px + 2, y, px, y + 2));
  const wood = kind === 'janggi' ? '#e9cf98' : '#e8c88f';
  return svg(`<rect width="${files}" height="${ranks}" fill="${wood}"/><rect x=".5" y=".5" width="${files - 1}" height="${ranks - 1}" fill="none" stroke="#5b3d1a" stroke-width=".06"/><g stroke="#5b3d1a" stroke-width=".03">${out.join('')}</g>`, `0 0 ${files} ${ranks}`);
}

/** A round xiangqi piece (an octagon in janggi) with its character. */
export function discSvg(ch: string, ink: string, octagon: boolean): string {
  const shape = octagon
    ? `<polygon points="${Array.from({ length: 8 }, (_, i) => { const a = Math.PI / 8 + i * Math.PI / 4; return `${(50 + 45 * Math.cos(a)).toFixed(1)},${(50 + 45 * Math.sin(a)).toFixed(1)}`; }).join(' ')}" fill="#f6e7c8" stroke="#6b4a22" stroke-width="3"/>`
    : '<circle cx="50" cy="50" r="44" fill="#f6e7c8" stroke="#6b4a22" stroke-width="3"/>';
  return svg(`${shape}<circle cx="50" cy="50" r="36" fill="none" stroke="${ink}" stroke-width="2.5"/>`
    + `<text x="50" y="51" font-size="42" text-anchor="middle" dominant-baseline="central" fill="${ink}" font-family="'Noto Serif CJK SC','Noto Sans CJK SC','Source Han Serif','Microsoft YaHei','PingFang SC',serif" font-weight="700">${ch}</text>`, '0 0 100 100');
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
  const def = fairyDef(id), { files, ranks } = sizeOf(def.start), c = `.fy-${id}`, b = def.board;
  const plain = !b ? null : b === 'shogi' ? woodSvg(files, ranks) : b === 'othello' ? greenSvg(files, ranks) : pointsSvg(files, ranks, b);
  const rules = [
    `${c} cg-board { background: ${plain ?? boardSvg(files, ranks, false)} center / 100% 100% no-repeat; }`,
    ...(plain ? [] : [`${c} .cg-wrap.orientation-black cg-board { background-image: ${boardSvg(files, ranks, true)}; }`]),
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
  // A wall (a square nobody may enter; "*" in the position): a grey stone block.
  rules.push(`${c} piece._-piece { background-image: ${def.wall === 'duck' ? DUCK : def.wall === 'burnt' ? BURNT : WALL}; }`);
  if (def.glyphs) {
    // Xiangqi style: Red (or Cho, blue, in janggi) moves first.
    const inks = b === 'janggi' ? ['#1d5fa8', '#b3261e'] : ['#b3261e', '#1c1c1c'];
    rules.push(`${c} .cg-wrap piece { background-size: 92%; }`);
    for (const [role, chars] of Object.entries(def.glyphs)) for (const [i, color] of (['white', 'black'] as const).entries()) {
      rules.push(`${c} piece.${role}-piece.${color} { background-image: ${discSvg(chars[i] ?? '', inks[i] ?? '#000', b === 'janggi')}; }`);
    }
    return rules.join('\n');
  }
  if (def.kanji) {
    // Shogi style: chessgroundx tells the two sides apart by the board's orientation (ally / enemy), as in shogi.
    for (const [role, ch] of Object.entries(def.kanji)) for (const [side, flip] of [['ally', false], ['enemy', true]] as const) for (const color of ['white', 'black'] as const) {
      const king = role === 'k' && ch === '玉' && color === 'black' ? '王' : ch;
      rules.push(`${c} piece.${role}-piece.${color}.${side} { background-image: ${wedgeSvg(king, role.length === 2, flip)}; }`);
    }
    return rules.join('\n');
  }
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
  if (def.kanji || def.glyphs) return '';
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
