import { chess, chess960Start, random960 } from './chess.ts';
import { draughts } from './draughts.ts';
import { FAIRY, fairyRules, sizeOf, type FairyDef } from './fairy.ts';
import { lichessRules, type LichessId } from './lichess.ts';
import { shogi } from './shogi.ts';
import { xiangqi } from './xiangqi.ts';
import type { GameId, Rules, Side } from './types.ts';

export type { Ending, GameId, GameRecord, RecordNode, Rules, Side, Step } from './types.ts';

/** Una variante di un gioco: stesse regole e stessi motori, ma un'altra partenza (o, in futuro, altre regole). */
export interface VariantDef {
  id: string;
  name: string;
  blurb: string;
  /** immagine della scheda */
  icon: string;
  /** posizione di una partita nuova; assente = quella del gioco */
  start?: () => string;
  /** la variante è un gioco a sé (altre regole): sceglierla apre quel gioco */
  game?: GameId;
}

export interface GameDef {
  id: GameId;
  name: string;
  /** una riga per la finestra di scelta */
  blurb: string;
  rules: Rules;
  /** nomi dei due colori; 'white' muove per primo */
  sides: Record<Side, string>;
  /** Maia («Chi la trova?» e avversario umano) esiste solo per gli scacchi */
  maia: boolean;
  /** «Valore pezzi» */
  worth: boolean;
  /** le regole stanno in ffish: va caricato prima di aprire il gioco */
  ffish?: true;
  /** forma della scacchiera: colonne × traverse */
  size: { files: number; ranks: number };
  /** righe in più sopra e sotto la scacchiera per i pezzi in mano (shogi): i pezzi che ci possono stare, in ordine */
  hands?: string[];
  /** varianti fra cui scegliere dopo il gioco; la prima è quella normale */
  variants?: VariantDef[];
  /** variante di un altro gioco: non ha una scheda sua all'avvio, sta fra le varianti di quello */
  parent?: GameId;
  /** pezzi in mano da rimettere in gioco, sopra e sotto la scacchiera (crazyhouse) */
  pockets?: true;
  /** la scheda all'avvio, se è diversa dal gioco (Capablanca apre gli «Scacchi grandi») */
  card?: { name: string; blurb: string; icon: string };
  /** variante di Fairy-Stockfish: regole di ffish, pezzi e nomi suoi */
  fairy?: FairyDef;
}

/** Le varianti di Lichess, come giochi figli degli scacchi; Fairy-Stockfish le gioca tutte. */
const LICHESS_DEFS: { id: LichessId; name: string; blurb: string; icon: string; pockets?: true }[] = [
  { id: 'crazyhouse', name: 'Crazyhouse', blurb: 'I pezzi presi passano a chi li ha presi, che li può rimettere sulla scacchiera.', icon: '♘', pockets: true },
  { id: 'atomic', name: 'Atomica', blurb: 'Ogni presa fa esplodere i pezzi intorno (non i pedoni): vince chi fa saltare il re.', icon: '✸' },
  { id: 'kingofthehill', name: 'Re della collina', blurb: 'Vince anche chi porta il re in una delle quattro case centrali.', icon: '♚' },
  { id: '3check', name: 'Tre scacchi', blurb: 'Vince anche chi dà scacco tre volte.', icon: '+3' },
  { id: 'horde', name: 'Orda', blurb: '36 pedoni bianchi contro l’esercito nero: il Nero vince mangiandoli tutti.', icon: '♙' },
  { id: 'racingkings', name: 'Corsa dei re', blurb: 'Vince chi porta per primo il re in ottava traversa. Vietato dare scacco.', icon: '⚑' },
  { id: 'antichess', name: 'Antiscacchi', blurb: 'Mangiare è obbligatorio: vince chi perde tutti i pezzi.', icon: '⇅' },
];

/** Le varianti di Fairy-Stockfish di una famiglia, come schede fra le varianti del suo gioco. */
const familyOf = (family: FairyDef['family']): VariantDef[] =>
  FAIRY.filter(v => v.family === family).map(v => ({ id: v.id, name: v.name, blurb: v.blurb, icon: v.icon, game: v.id }));
function fairyGame(v: FairyDef): GameDef {
  return {
    id: v.id as GameId, name: v.name, blurb: v.blurb, rules: fairyRules(v), sides: { white: 'Bianco', black: 'Nero' }, maia: false, worth: false, ffish: true,
    size: sizeOf(v.start), parent: v.family, fairy: v, ...(v.hand ? { hands: v.hand } : {}),
  };
}

export const GAMES: GameDef[] = [
  { id: 'chess', name: 'Scacchi', blurb: 'Analisi con più motori, partite contro il computer o contro Maia.', rules: chess, sides: { white: 'Bianco', black: 'Nero' }, maia: true, worth: true, size: { files: 8, ranks: 8 },
    variants: [
      { id: 'standard', name: 'Classici', blurb: 'Le regole di sempre.', icon: '♞' },
      { id: '960', name: 'Fischer Random', blurb: 'Chess960: i pezzi della prima traversa mescolati, una delle 960 partenze.', icon: '🎲', start: () => chess960Start(random960()) },
      ...LICHESS_DEFS.map(v => ({ id: v.id, name: v.name, blurb: v.blurb, icon: v.icon, game: v.id })),
      ...familyOf('chess'),
    ] },
  { ...fairyGame(FAIRY.find(v => v.id === 'capablanca')!), parent: undefined, card: { name: 'Scacchi grandi', blurb: 'Scacchiere 10×8, 9×9 e 10×10, con pezzi che muovono da due pezzi insieme.', icon: '♜' },
    variants: familyOf('capablanca').map(v => (v.game === 'capablanca' ? { ...v, game: undefined } : v)) },
  { id: 'xiangqi', name: 'Xiangqi', blurb: 'Gli scacchi cinesi: analisi e partite contro il computer.', rules: xiangqi, sides: { white: 'Rosso', black: 'Nero' }, maia: false, worth: false, ffish: true, size: { files: 9, ranks: 10 } },
  { id: 'shogi', name: 'Shogi', blurb: 'Gli scacchi giapponesi: analisi e partite contro il computer.', rules: shogi, sides: { white: 'Sente', black: 'Gote' }, maia: false, worth: false, ffish: true, size: { files: 9, ranks: 9 }, hands: ['p', 'l', 'n', 's', 'g', 'b', 'r'] },
  ...LICHESS_DEFS.map((v): GameDef => ({
    id: v.id, name: v.name, blurb: v.blurb, rules: lichessRules(v.id), sides: { white: 'Bianco', black: 'Nero' }, maia: false, worth: false,
    size: { files: 8, ranks: 8 }, parent: 'chess', ...(v.pockets ? { pockets: true as const } : {}),
  })),
  ...FAIRY.filter(v => v.id !== 'capablanca').map(fairyGame),
  { id: 'draughts', name: 'Dama', blurb: 'Dama internazionale, 10×10: analisi e partite contro il computer.', rules: draughts, sides: { white: 'Bianco', black: 'Nero' }, maia: false, worth: false, size: { files: 10, ranks: 10 } },
];

export const gameDef = (id: GameId): GameDef => GAMES.find(g => g.id === id)!;
/** I giochi con una scheda loro all'avvio (le varianti stanno dentro il loro gioco). */
export const TOP_GAMES = GAMES.filter(g => !g.parent);
/** Si gioca su una scacchiera degli scacchi (chessground), con i suoi pezzi: gli scacchi e le loro varianti. */
export const chessBoard = (id: GameId) => id === 'chess' || (gameDef(id).parent === 'chess' && !gameDef(id).fairy);
export const isGame = (id: unknown): id is GameId => GAMES.some(g => g.id === id);
export const rulesFor = (id: GameId): Rules => gameDef(id).rules;
/** La variante indicata, se il gioco ce l'ha; altrimenti la prima (null se il gioco non ha varianti). */
export const variantOf = (id: GameId, v?: string | null): VariantDef | null => {
  const list = gameDef(id).variants;
  return list ? list.find(x => x.id === v) ?? list[0] : null;
};
