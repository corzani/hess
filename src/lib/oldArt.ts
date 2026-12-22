/**
 * Traditional pieces for the old and Asian chess games, drawn here (viewBox 0 0 45 45, the same line as the chess set).
 * Thai: the shapes of a makruk set (khun and met as small stupas, khon with a pointed bud, rua as a block,
 * bia as flat discs). Arab: the abstract shapes of shatranj sets (rukh with a notch, fil with two tusks,
 * faras with one ear, shah and firzan as domes).
 */
export type Look = 'thai' | 'arab';

interface Ink { fill: string; line: string; detail: string }
const ink = (white: boolean): Ink => white ? { fill: '#fff', line: '#000', detail: '#000' } : { fill: '#000', line: '#000', detail: '#fff' };
const shape = (d: string, k: Ink) => `<path d="${d}" fill="${k.fill}" stroke="${k.line}" stroke-width="1.5" stroke-linejoin="round"/>`;
const mark = (d: string, k: Ink) => `<path d="${d}" fill="none" stroke="${k.detail}" stroke-width="1.2" stroke-linecap="round"/>`;

// Thai. Every piece stands on the same foot.
const thaiFoot = (k: Ink, w = 12) => shape(`M${22.5 - w} 39.5 h${2 * w} v-2.5 q0 -2 -3 -2 h-${2 * w - 6} q-3 0 -3 2 z`, k);
const THAI: Record<string, (k: Ink) => string> = {
  king: k => thaiFoot(k) + shape('M11.5 35 C11.5 27 15.5 24 19 22.5 L19 20.5 L26 20.5 L26 22.5 C29.5 24 33.5 27 33.5 35 Z', k)
    + shape('M17.5 20.5 L27.5 20.5 L26 16.5 L19 16.5 Z', k) + shape('M19 16.5 L26 16.5 L24.5 12.5 L20.5 12.5 Z', k)
    + shape('M20.5 12.5 L24.5 12.5 L22.5 6.5 Z', k) + `<circle cx="22.5" cy="6" r="1.6" fill="${k.fill}" stroke="${k.line}" stroke-width="1.2"/>`
    + mark('M16 30 h13', k),
  met: k => thaiFoot(k, 10) + shape('M12.5 35 C12.5 29 16.5 26 19.5 25 L25.5 25 C28.5 26 32.5 29 32.5 35 Z', k)
    + shape('M18.5 25 L26.5 25 L22.5 14 Z', k) + mark('M18 31 h9', k),
  khon: k => thaiFoot(k, 10) + shape('M14.5 35 L17 26 L28 26 L30.5 35 Z', k)
    + shape('M22.5 7 C15.5 12.5 14.5 20 17.5 26 L27.5 26 C30.5 20 29.5 12.5 22.5 7 Z', k) + mark('M20 20 L25.5 14.5', k) + mark('M19 30.5 h7', k),
  horse: k => thaiFoot(k, 11) + shape('M14 35 C14 28 16 24 18 21 C15 20 12 18 12.5 15 C13 12 17 10 20 9 L21 6 L23.5 8.5 C28 9 32 13 32 20 C32 26 31 31 31 35 Z', k)
    + `<circle cx="18" cy="13" r="1.3" fill="${k.detail}"/>` + mark('M23 11 C26 14 27.5 18 27.5 23', k),
  boat: k => thaiFoot(k) + shape('M12.5 35 L14 21 L31 21 L32.5 35 Z', k) + shape('M11 21 L13 15 L32 15 L34 21 Z', k)
    + mark('M15.5 28 h14', k),
  disc: k => shape('M9 30 L9 34.5 C9 39 36 39 36 34.5 L36 30 Z', k) + `<ellipse cx="22.5" cy="30" rx="13.5" ry="4.5" fill="${k.fill}" stroke="${k.line}" stroke-width="1.5"/>`
    + `<ellipse cx="22.5" cy="30" rx="6" ry="1.6" fill="none" stroke="${k.detail}" stroke-width="1.1"/>`,
};

// Arab: a dome body on a low foot; the head tells the piece.
const arabBody = (k: Ink, top: number, w = 10) => shape(`M${22.5 - w - 2} 39.5 h${2 * w + 4} v-2 q0 -2 -2 -2 L${22.5 + w} ${top + 6} C${22.5 + w} ${top} ${22.5 - w} ${top} ${22.5 - w} ${top + 6} L${22.5 - w} 35.5 q-2 0 -2 2 z`, k);
const ARAB: Record<string, (k: Ink) => string> = {
  shah: k => arabBody(k, 12) + shape('M17 13 C17 6 28 6 28 13 Z', k) + mark('M14 30 h17', k) + mark('M14 25.5 h17', k),
  firzan: k => arabBody(k, 18) + shape('M19 19 C19 13.5 26 13.5 26 19 Z', k) + mark('M14 30 h17', k),
  fil: k => arabBody(k, 18) + shape('M14.5 22 C13 17 13.5 12 16 9 C18 12 19 16 19.5 19.5 Z', k) + shape('M30.5 22 C32 17 31.5 12 29 9 C27 12 26 16 25.5 19.5 Z', k) + mark('M14 30 h17', k),
  faras: k => arabBody(k, 17) + shape('M24 18 C25 13 27 9 31 6.5 C31 11 30.5 15 29.5 19.5 Z', k) + mark('M14 30 h17', k),
  rukh: k => shape('M10.5 39.5 h24 v-2 q0 -2 -2 -2 L32.5 13 L25.5 13 L22.5 21 L19.5 13 L12.5 13 L12.5 35.5 q-2 0 -2 2 z', k) + mark('M15 30 h15', k),
  baidaq: k => arabBody(k, 23, 8) + mark('M16 31 h13', k),
  // Courier's own pieces.
  man: k => arabBody(k, 16) + `<circle cx="22.5" cy="13" r="3.5" fill="${k.fill}" stroke="${k.line}" stroke-width="1.5"/>` + mark('M14 30 h17', k),
  wazir: k => arabBody(k, 18) + shape('M18.5 19.5 L18.5 13.5 L26.5 13.5 L26.5 19.5 Z', k) + mark('M14 30 h17', k),
  courier: k => arabBody(k, 15) + shape('M20 17 L22.5 4.5 L25 17 Z', k) + mark('M14 30 h17', k) + mark('M14 25.5 h17', k),
  bers: k => arabBody(k, 15) + shape('M15 18 L14.5 9 L19 13.5 L22.5 7 L26 13.5 L30.5 9 L30 18 Z', k) + mark('M14 30 h17', k),
};

/** Each piece's drawing, by its name in the variant's data. */
const BY_NAME: Record<Look, Record<string, string>> = {
  thai: { KING: 'king', MET: 'met', GENERAL: 'met', KHON: 'khon', ELEPHANT: 'khon', KNIGHT: 'horse', ROOK: 'boat', PAWN: 'disc', AI_WOK: 'boat+horse' },
  arab: { KING: 'shah', FERZ: 'firzan', ALFIL: 'fil', KNIGHT: 'faras', ROOK: 'rukh', PAWN: 'baidaq', MAN: 'man', WAZIR: 'wazir', COURIER: 'courier', BERS: 'bers', BISHOP: 'fil' },
};

/** The SVG body (no outer element) of a traditional piece, or null when the set has none for it. */
export function oldPiece(look: Look, name: string, white: boolean): string | null {
  const art = BY_NAME[look][name];
  if (!art) return null;
  const set = look === 'thai' ? THAI : ARAB, k = ink(white);
  const [main = '', badge] = art.split('+');
  const draw = set[main];
  if (!draw) return null;
  if (!badge) return draw(k);
  const small = set[badge];
  // The second piece small at the bottom right, as for the compound chess pieces.
  return `<svg x="-2" y="-1" width="39" height="39" viewBox="0 0 45 45">${draw(k)}</svg>`
    + (small ? `<svg x="23" y="22" width="23" height="23" viewBox="0 0 45 45">${small(k)}</svg>` : '');
}

export const oldNames = (look: Look): string[] => Object.keys(BY_NAME[look]);
