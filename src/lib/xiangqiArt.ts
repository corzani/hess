/**
 * Disegni dello xiangqi, fatti qui: scacchiera con fiume e palazzi, pezzi tondi col carattere.
 * I pezzi stanno al centro delle caselle di chessgroundx: le linee passano quindi per i centri.
 */
const svg = (body: string, view: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">${body}</svg>`)}")`;

function boardSvg(): string {
  const line = (x1: number, y1: number, x2: number, y2: number) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  const out: string[] = [];
  for (let y = 0; y < 10; y++) out.push(line(.5, y + .5, 8.5, y + .5));
  for (let x = 0; x < 9; x++) {
    // Il fiume interrompe le colonne interne.
    if (x === 0 || x === 8) out.push(line(x + .5, .5, x + .5, 9.5));
    else out.push(line(x + .5, .5, x + .5, 4.5), line(x + .5, 5.5, x + .5, 9.5));
  }
  // Palazzi: le due diagonali.
  for (const y of [.5, 7.5]) out.push(line(3.5, y, 5.5, y + 2), line(5.5, y, 3.5, y + 2));
  const river = '<text x="2.5" y="5.16" font-size=".5" text-anchor="middle" fill="#6b4a22" font-family="serif">楚 河</text><text x="6.5" y="5.16" font-size=".5" text-anchor="middle" fill="#6b4a22" font-family="serif">漢 界</text>';
  return svg(`<rect width="9" height="10" fill="#e8c88f"/><rect x=".5" y=".5" width="8" height="9" fill="none" stroke="#5b3d1a" stroke-width=".06"/><g stroke="#5b3d1a" stroke-width=".03">${out.join('')}</g>${river}`, '0 0 9 10');
}

/** Ruolo di chessgroundx (lettera della FEN di Fairy-Stockfish) → carattere per il Rosso e per il Nero. */
const CHARS: Record<string, [string, string]> = {
  k: ['帥', '將'], a: ['仕', '士'], b: ['相', '象'], n: ['傌', '馬'], r: ['俥', '車'], c: ['炮', '砲'], p: ['兵', '卒'],
};
function pieceSvg(ch: string, red: boolean): string {
  const ink = red ? '#b3261e' : '#1c1c1c';
  return svg(`<circle cx="50" cy="50" r="44" fill="#f6e7c8" stroke="#6b4a22" stroke-width="3"/><circle cx="50" cy="50" r="37" fill="none" stroke="${ink}" stroke-width="2.5"/>`
    + `<text x="50" y="51" font-size="44" text-anchor="middle" dominant-baseline="central" fill="${ink}" font-family="'Noto Serif CJK SC','Noto Sans CJK SC','Source Han Serif','Microsoft YaHei','PingFang SC',serif" font-weight="700">${ch}</text>`, '0 0 100 100');
}

/** CSS della scacchiera dello xiangqi, valido dentro un contenitore con classe `xq`. */
export function xiangqiCss(): string {
  const rules = [
    `.xq cg-board { background: ${boardSvg()} center / 100% 100% no-repeat; }`,
    '.xq cg-board square, .xq .cg-wrap piece { width: calc(100% / 9); height: 10%; }',
    '.xq .cg-wrap piece { background-size: 92%; background-position: center; background-repeat: no-repeat; }',
    '.xq cg-board square.last-move { background: radial-gradient(circle, rgb(226 178 50 / .65) 0 50%, transparent 52%); }',
    '.xq cg-board square.check { background: radial-gradient(circle, #e0393a 0 45%, transparent 60%); }',
    // Coordinate di chessgroundx: lettere in basso, numeri a destra, al centro di ogni colonna e traversa.
    '.xq .cg-wrap coords { position: absolute; display: flex; pointer-events: none; font: 600 9px/1 sans-serif; color: #5b3d1a; opacity: .8; z-index: 1; }',
    '.xq .cg-wrap coords coord { flex: 1 1 0; display: flex; }',
    '.xq .cg-wrap coords.bottom { left: 0; bottom: 1px; width: 100%; flex-flow: row; }',
    '.xq .cg-wrap coords.bottom.black { flex-flow: row-reverse; }',
    '.xq .cg-wrap coords.bottom coord { justify-content: center; align-items: flex-end; }',
    '.xq .cg-wrap coords.side { right: 2px; top: 0; height: 100%; flex-flow: column-reverse; }',
    '.xq .cg-wrap coords.side.black { flex-flow: column; }',
    '.xq .cg-wrap coords.side coord { align-items: center; justify-content: flex-end; }',
  ];
  for (const [role, [red, black]] of Object.entries(CHARS)) {
    rules.push(`.xq .cg-wrap piece.${role}-piece.white { background-image: ${pieceSvg(red, true)}; }`);
    rules.push(`.xq .cg-wrap piece.${role}-piece.black { background-image: ${pieceSvg(black, false)}; }`);
  }
  return rules.join('\n');
}

let added = false;
/** Aggiunge una volta sola il CSS alla pagina. */
export function useXiangqiCss() {
  if (added) return;
  added = true;
  const el = document.createElement('style');
  el.textContent = xiangqiCss();
  document.head.append(el);
}
