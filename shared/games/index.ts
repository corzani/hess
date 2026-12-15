import { chess } from './chess.ts';
import type { GameId, Rules, Side } from './types.ts';

export type { Ending, GameId, GameRecord, RecordNode, Rules, Side, Step } from './types.ts';

export interface GameDef {
  id: GameId;
  name: string;
  /** una riga per la finestra di scelta */
  blurb: string;
  /** null = non ancora disponibile */
  rules: Rules | null;
  /** nomi dei due colori; 'white' muove per primo */
  sides: Record<Side, string>;
  /** Maia («Chi la trova?» e avversario umano) esiste solo per gli scacchi */
  maia: boolean;
  /** «Valore pezzi» */
  worth: boolean;
}

export const GAMES: GameDef[] = [
  { id: 'chess', name: 'Scacchi', blurb: 'Analisi con più motori, partite contro il computer o contro Maia.', rules: chess, sides: { white: 'Bianco', black: 'Nero' }, maia: true, worth: true },
  { id: 'xiangqi', name: 'Xiangqi', blurb: 'Gli scacchi cinesi.', rules: null, sides: { white: 'Rosso', black: 'Nero' }, maia: false, worth: false },
  { id: 'shogi', name: 'Shogi', blurb: 'Gli scacchi giapponesi.', rules: null, sides: { white: 'Sente', black: 'Gote' }, maia: false, worth: false },
];

export const gameDef = (id: GameId): GameDef => GAMES.find(g => g.id === id)!;
export const isGame = (id: unknown): id is GameId => GAMES.some(g => g.id === id);
/** Le regole di un gioco disponibile; eccezione per uno non ancora pronto. */
export function rulesFor(id: GameId): Rules {
  const r = gameDef(id).rules;
  if (!r) throw new Error(`${gameDef(id).name}: non ancora disponibile`);
  return r;
}
