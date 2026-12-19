/**
 * International draughts drawings, made here: a 10×10 board with the numbers of the dark squares (1–50, as games
 * write them), round men and kings with a crown.
 * The numbers are in the background: flipping the board changes the background (chessgroundx sets `orientation-black`).
 */
const svg = (body: string, view: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">${body}</svg>`)}")`;

function boardSvg(flip: boolean): string {
  const out: string[] = ['<rect width="10" height="10" fill="#f1e2c2"/>'];
  for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
    if ((r + c) % 2 === 0) continue;
    const n = r * 5 + Math.floor(c / 2) + 1, x = flip ? 9 - c : c, y = flip ? 9 - r : r;
    out.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="#a8774f"/>`,
      `<text x="${x + .07}" y="${y + .25}" font-size=".22" fill="#f6e9d2" fill-opacity=".8" font-family="sans-serif" font-weight="600">${n}</text>`);
  }
  return svg(out.join(''), '0 0 10 10');
}

function pieceSvg(white: boolean, king: boolean): string {
  const [fill, edge, ring] = white ? ['#f7f2e8', '#7d6d58', '#cbbfa9'] : ['#2b2522', '#0d0b0a', '#544a43'];
  const crown = king ? `<path d="M31 61 L31 41 L41 51 L50 35 L59 51 L69 41 L69 61 Z" fill="#d2a23a" stroke="${white ? '#8a6a1e' : '#f0cf73'}" stroke-width="2.5" stroke-linejoin="round"/>` : '';
  return svg(`<circle cx="50" cy="53" r="41" fill="${edge}"/><circle cx="50" cy="49" r="41" fill="${fill}" stroke="${edge}" stroke-width="3"/>`
    + `<circle cx="50" cy="49" r="30" fill="none" stroke="${ring}" stroke-width="3"/><circle cx="50" cy="49" r="19" fill="none" stroke="${ring}" stroke-width="2.5"/>${crown}`, '0 0 100 100');
}

/** CSS for the draughts board, valid inside a container with class `dr`. */
export function draughtsCss(): string {
  return [
    `.dr cg-board { background: ${boardSvg(false)} center / 100% 100% no-repeat; }`,
    `.dr .cg-wrap.orientation-black cg-board { background-image: ${boardSvg(true)}; }`,
    '.dr cg-board square, .dr .cg-wrap piece { width: 10%; height: 10%; }',
    '.dr .cg-wrap piece { background-size: 90%; background-position: center; background-repeat: no-repeat; }',
    '.dr cg-board square.last-move { background-color: rgb(226 178 50 / .5); }',
    `.dr .cg-wrap piece.m-piece.white { background-image: ${pieceSvg(true, false)}; }`,
    `.dr .cg-wrap piece.m-piece.black { background-image: ${pieceSvg(false, false)}; }`,
    `.dr .cg-wrap piece.k-piece.white { background-image: ${pieceSvg(true, true)}; }`,
    `.dr .cg-wrap piece.k-piece.black { background-image: ${pieceSvg(false, true)}; }`,
  ].join('\n');
}

let added = false;
/** Adds the CSS to the page, once. */
export function useDraughtsCss() {
  if (added) return;
  added = true;
  const el = document.createElement('style');
  el.textContent = draughtsCss();
  document.head.append(el);
}
