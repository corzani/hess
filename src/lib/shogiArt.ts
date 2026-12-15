/**
 * Disegni dello shogi, fatti qui: scacchiera di legno con le quattro stelle, pezzi a cuneo col kanji,
 * rossi quelli promossi. I pezzi dell'avversario sono girati (lo shogi distingue i lati così, non col colore).
 * Anche i pezzi in mano, sopra e sotto la scacchiera, col numero quando sono più d'uno.
 */
const svg = (body: string, view: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">${body}</svg>`)}")`;

function boardSvg(): string {
  const out: string[] = [];
  for (let i = 1; i < 9; i++) out.push(`<line x1="${i}" y1="0" x2="${i}" y2="9"/><line x1="0" y1="${i}" x2="9" y2="${i}"/>`);
  const stars = [[3, 3], [6, 3], [3, 6], [6, 6]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r=".07" fill="#3b2a14"/>`).join('');
  return svg(`<rect width="9" height="9" fill="#e6c07b"/><rect width="9" height="9" fill="none" stroke="#3b2a14" stroke-width=".06"/><g stroke="#3b2a14" stroke-width=".025">${out.join('')}</g>${stars}`, '0 0 9 9');
}

/** Ruolo di chessgroundx → kanji. Il re del Sente è 玉, quello del Gote 王 (come nelle partite vere). */
const CHARS: Record<string, string> = {
  p: '歩', l: '香', n: '桂', s: '銀', g: '金', b: '角', r: '飛',
  pp: 'と', pl: '杏', pn: '圭', ps: '全', pb: '馬', pr: '龍',
};
/** I pezzi più importanti sono un po' più grandi, come nei pezzi di legno. */
const SIZE: Record<string, number> = { k: 1, r: .97, b: .97, pr: .97, pb: .97, g: .93, s: .93, ps: .93, n: .9, pn: .9, l: .88, pl: .88, p: .85, pp: .85 };

function pieceSvg(ch: string, red: boolean, flip: boolean, size: number): string {
  const ink = red ? '#b3261e' : '#1c1c1c', w = 40 * size, top = 50 - 44 * size, bot = 50 + 42 * size, shoulder = top + 14 * size;
  const shape = `M50 ${top} L${50 + w * .78} ${shoulder} L${50 + w} ${bot} L${50 - w} ${bot} L${50 - w * .78} ${shoulder} Z`;
  const body = `<path d="${shape}" fill="#f3d9a4" stroke="#7a5a2b" stroke-width="2.5" stroke-linejoin="round"/>`
    + `<text x="50" y="${50 + 6 * size}" font-size="${46 * size}" text-anchor="middle" dominant-baseline="central" fill="${ink}" `
    + `font-family="'Noto Serif CJK JP','Noto Sans CJK JP','Source Han Serif','Yu Mincho','Hiragino Mincho ProN','MS Mincho',serif" font-weight="700">${ch}</text>`;
  return svg(flip ? `<g transform="rotate(180 50 50)">${body}</g>` : body, '0 0 100 100');
}

/** CSS della scacchiera dello shogi, valido dentro un contenitore con classe `sh`. */
export function shogiCss(): string {
  const rules = [
    `.sh cg-board { background: ${boardSvg()} center / 100% 100% no-repeat; }`,
    '.sh cg-board square, .sh .cg-wrap piece { width: calc(100% / 9); height: calc(100% / 9); }',
    '.sh piece { background-size: 96%; background-position: center; background-repeat: no-repeat; }',
    '.sh cg-board square.last-move { background-color: rgb(210 150 40 / .38); }',
    '.sh cg-board square.check { background: radial-gradient(circle, #e0393a 0 40%, transparent 65%); }',
    '.sh cg-board square.move-dest { background: radial-gradient(rgb(20 85 30 / .5) 19%, transparent 21%); }',
    '.sh cg-board square.oc.move-dest { background: radial-gradient(transparent 0 70%, rgb(20 85 30 / .35) 72%); }',
    // Coordinate: numeri da 9 a 1 in alto, lettere da a a i a destra (come le mosse "P-7f").
    '.sh .cg-wrap coords { position: absolute; display: flex; pointer-events: none; font: 600 9px/1 sans-serif; color: #3b2a14; opacity: .75; z-index: 1; }',
    '.sh .cg-wrap coords coord { flex: 1 1 0; display: flex; }',
    '.sh .cg-wrap coords.top { left: 0; top: 1px; width: 100%; flex-flow: row-reverse; }',
    '.sh .cg-wrap coords.top.black { flex-flow: row; }',
    '.sh .cg-wrap coords.top coord { justify-content: center; }',
    '.sh .cg-wrap coords.side { right: 2px; top: 0; height: 100%; flex-flow: column; }',
    '.sh .cg-wrap coords.side.black { flex-flow: column-reverse; }',
    '.sh .cg-wrap coords.side coord { align-items: center; justify-content: flex-end; }',
    // Pezzi in mano: una fila di sette caselle, il numero in basso a destra; quelli che mancano appena accennati.
    '.sh .pocket { display: flex; justify-content: center; width: 100%; height: 100%; }',
    '.sh .pocket square { position: relative; flex: 0 0 calc(100% / 9); height: 100%; }',
    '.sh .pocket piece { position: absolute; inset: 0; width: 100%; height: 100%; cursor: pointer; }',
    '.sh .pocket piece[data-nb="0"] { opacity: .14; cursor: default; }',
    '.sh .pocket piece:not([data-nb="0"]):not([data-nb="1"])::after { content: attr(data-nb); position: absolute; right: 2%; bottom: 2%; min-width: 1.3em; padding: 0 2px; border-radius: 8px; background: #3b2a14; color: #fff; font: 700 11px/1.3 sans-serif; text-align: center; }',
    '.sh .pocket square.selected-square { background: rgb(20 85 30 / .3); border-radius: 6px; }',
    '.sh .pocket square.last-move { background: rgb(210 150 40 / .35); border-radius: 6px; }',
  ];
  const roles = { ...CHARS, k: '' };
  for (const role of Object.keys(roles)) {
    const red = role.length === 2, size = SIZE[role] ?? .9;
    for (const [side, flip] of [['ally', false], ['enemy', true]] as const) {
      for (const color of ['white', 'black'] as const) {
        const ch = role === 'k' ? (color === 'white' ? '玉' : '王') : CHARS[role];
        rules.push(`.sh piece.${role}-piece.${color}.${side} { background-image: ${pieceSvg(ch, red, flip, size)}; }`);
      }
    }
  }
  return rules.join('\n');
}

let added = false;
/** Aggiunge una volta sola il CSS alla pagina. */
export function useShogiCss() {
  if (added || typeof document === 'undefined') return;
  added = true;
  const el = document.createElement('style');
  el.textContent = shogiCss();
  document.head.appendChild(el);
}
