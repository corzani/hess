import { chess } from './chess.ts';
import { draughts } from './draughts.ts';
import { shogi } from './shogi.ts';
import { xiangqi } from './xiangqi.ts';
import type { GameId, Rules, Side } from './types.ts';

export type { Ending, GameId, GameRecord, RecordNode, Rules, Side, Step } from './types.ts';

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
  /** righe in più sopra e sotto la scacchiera per i pezzi in mano (shogi) */
  hands?: true;
}

export const GAMES: GameDef[] = [
  { id: 'chess', name: 'Scacchi', blurb: 'Analisi con più motori, partite contro il computer o contro Maia.', rules: chess, sides: { white: 'Bianco', black: 'Nero' }, maia: true, worth: true, size: { files: 8, ranks: 8 } },
  { id: 'xiangqi', name: 'Xiangqi', blurb: 'Gli scacchi cinesi: analisi e partite contro il computer.', rules: xiangqi, sides: { white: 'Rosso', black: 'Nero' }, maia: false, worth: false, ffish: true, size: { files: 9, ranks: 10 } },
  { id: 'shogi', name: 'Shogi', blurb: 'Gli scacchi giapponesi: analisi e partite contro il computer.', rules: shogi, sides: { white: 'Sente', black: 'Gote' }, maia: false, worth: false, ffish: true, size: { files: 9, ranks: 9 }, hands: true },
  { id: 'draughts', name: 'Dama', blurb: 'Dama internazionale, 10×10: analisi e partite contro il computer.', rules: draughts, sides: { white: 'Bianco', black: 'Nero' }, maia: false, worth: false, size: { files: 10, ranks: 10 } },
];

export const gameDef = (id: GameId): GameDef => GAMES.find(g => g.id === id)!;
export const isGame = (id: unknown): id is GameId => GAMES.some(g => g.id === id);
export const rulesFor = (id: GameId): Rules => gameDef(id).rules;
