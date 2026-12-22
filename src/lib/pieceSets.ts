/**
 * Piece sets to choose from: for chess (and every game drawn with chess pieces) and for xiangqi.
 * The first of each list is the default, drawn by the CSS already on the page; the others are SVG files
 * (src/assets/pieces, credits there) turned into CSS that applies inside an element with class `cs-<id>` / `xs-<id>`.
 */
export const CHESS_SETS = [
  { id: 'cburnett', name: 'Classic', credit: 'Colin M.L. Burnett · GPLv2+' },
  { id: 'rhosgfx', name: 'RhosGFX', credit: 'RhosGFX · CC0' },
  { id: 'mpchess', name: 'MPChess', credit: 'Maxime Chupin · GPLv3+' },
  { id: 'totoy', name: 'Totoy', credit: 'Kosal Sen · CC BY 4.0' },
] as const;
export const XIANGQI_SETS = [
  { id: 'hess', name: 'Hess', credit: '' },
  { id: 'playok', name: 'PlayOK', credit: 'Sebastian Pipping, after PlayOK · CC0' },
  { id: 'ccbridge', name: 'CCBridge', credit: 'Sebastian Pipping · CC0' },
] as const;
export type ChessSet = (typeof CHESS_SETS)[number]['id'];
export type XiangqiSet = (typeof XIANGQI_SETS)[number]['id'];
export interface PieceChoice { chess: ChessSet; xiangqi: XiangqiSet }
export const DEFAULT_PIECES: PieceChoice = { chess: 'cburnett', xiangqi: 'hess' };

const isChessSet = (x: unknown): x is ChessSet => CHESS_SETS.some(s => s.id === x);
const isXiangqiSet = (x: unknown): x is XiangqiSet => XIANGQI_SETS.some(s => s.id === x);
/** The saved choice; anything unknown falls back to the default. */
export function parsePieces(raw: string | null | undefined): PieceChoice {
  let x: unknown = null;
  try { x = JSON.parse(raw ?? 'null'); } catch { /* the default */ }
  const o = typeof x === 'object' && x !== null ? x as Record<string, unknown> : {};
  return { chess: isChessSet(o.chess) ? o.chess : DEFAULT_PIECES.chess, xiangqi: isXiangqiSet(o.xiangqi) ? o.xiangqi : DEFAULT_PIECES.xiangqi };
}

/**
 * The file made fit to scale as a background: no XML prolog, metadata or comments, and a viewBox
 * (some files only have width and height, and would not shrink to the square).
 */
export function fitSvg(src: string): string {
  let s = src.replace(/<\?xml[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<metadata[\s\S]*?<\/metadata>/g, '').trim();
  s = s.replace(/<svg\b[^>]*>/, tag => {
    const attr = (n: string) => new RegExp(`\\s${n}="([^"]*)"`).exec(tag)?.[1];
    let out = tag;
    if (!attr('viewBox')) {
      const w = parseFloat(attr('width') ?? ''), h = parseFloat(attr('height') ?? '');
      if (w > 0 && h > 0) out = out.replace(/^<svg\b/, `<svg viewBox="0 0 ${w} ${h}"`);
    }
    return out.replace(/\s(width|height)="[^"]*"/g, '');
  });
  return s;
}
export const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

/** The file of a chess piece in a set: lichess's names (wK, bN…). */
export const chessFile = (letter: string, white: boolean) => `${white ? 'w' : 'b'}${letter.toUpperCase()}.svg`;
const ROLES: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
/** The CSS of a chess set: chessground's pieces, also those in hand. */
export function chessSetCss(id: ChessSet, files: Record<string, string>): string {
  const out: string[] = [];
  for (const [letter, role] of Object.entries(ROLES)) for (const white of [true, false]) {
    const src = files[chessFile(letter, white)];
    if (src) out.push(`.cs-${id} .cg-wrap piece.${role}.${white ? 'white' : 'black'} { background-image: ${svgUrl(fitSvg(src))}; }`);
  }
  return out.join('\n');
}

/** chessgroundx role in xiangqi → the file's name (xiangqi-setup's). */
export const XIANGQI_FILES: Record<string, string> = { k: 'king', a: 'advisor', b: 'elephant', n: 'horse', r: 'chariot', c: 'cannon', p: 'pawn' };
export function xiangqiSetCss(id: XiangqiSet, files: Record<string, string>): string {
  const out: string[] = [];
  for (const [role, name] of Object.entries(XIANGQI_FILES)) for (const white of [true, false]) {
    const src = files[`${white ? 'red' : 'black'}_${name}.svg`];
    if (src) out.push(`.xs-${id} .xq .cg-wrap piece.${role}-piece.${white ? 'white' : 'black'} { background-image: ${svgUrl(fitSvg(src))}; }`);
  }
  return out.join('\n');
}
