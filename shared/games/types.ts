/** Ciò che l'app deve sapere di un gioco (scacchi, xiangqi, shogi…): regole, notazione, formati. */

export type GameId = 'chess' | 'xiangqi' | 'shogi' | 'draughts'
  // varianti degli scacchi di Lichess: giochi a sé (regole, motori e partite loro), elencati sotto gli scacchi
  | 'crazyhouse' | 'atomic' | 'kingofthehill' | '3check' | 'horde' | 'racingkings' | 'antichess'
  // le altre varianti di Fairy-Stockfish (vedi fairy.ts)
  | import('./fairy.ts').FairyId;
/** Chi muove per primo è sempre 'white', anche dove il colore ha un altro nome. */
export type Side = 'white' | 'black';

/** Fine della partita: chi ha vinto (null = patta) e perché, in una frase breve. */
export interface Ending { winner: Side | null; why: string }
/** Una mossa giocata: la scrittura standard per i motori, quella per le persone e la posizione dopo. */
export interface Step { uci: string; san: string; fen: string }

/** Una partita letta da un file: le mosse sono nella notazione del gioco, con le varianti. */
export interface RecordNode { san: string; children: RecordNode[] }
export interface GameRecord {
  headers: Map<string, string>;
  /** posizione di partenza; null se il file ne indica una non valida */
  start: string | null;
  moves: RecordNode[];
}

export interface Rules {
  readonly id: GameId;
  /** posizione iniziale */
  readonly start: string;
  /** Il testo sembra una posizione (FEN o simile) di questo gioco? */
  isFen(text: string): boolean;
  /** La posizione scritta in forma standard; eccezione se non è valida. */
  fen(text: string): string;
  turn(fen: string): Side;
  /** semimosse giocate dall'inizio, secondo i contatori della posizione */
  ply(fen: string): number;
  /** null se la mossa non è legale; accetta anche le scritture alternative (es. arrocco "re prende torre"). */
  play(fen: string, uci: string): Step | null;
  /** case di partenza → case di arrivo, per la scacchiera */
  dests(fen: string): Map<string, string[]>;
  /** Pezzi fra cui scegliere arrivando su `to` (promozione); vuoto se non c'è scelta. */
  promotions(fen: string, from: string, to: string): string[];
  /** caselle di partenza e arrivo di una mossa, per evidenziarle */
  squares(uci: string): [string, string] | null;
  isCheck(fen: string): boolean;
  /** Fine decisa dalla sola posizione (matto, stallo…). */
  ending(fen: string): Ending | null;
  /** Fine decisa da tutta la partita: anche ripetizioni e regole sul numero di mosse. fens[i + 1] = fens[i] dopo moves[i]. */
  outcome(fens: string[], moves: string[]): Ending | null;
  /** Stessa posizione con l'altro a muovere: per chiedere al motore cosa minaccia l'avversario. */
  passTurn(fen: string): string;
  /** Mossa scritta per le persone, come va mostrata (es. figurine). */
  show(san: string): string;
  /** Mossa scritta per le persone → scrittura standard; null se non è legale. */
  fromSan(fen: string, san: string): string | null;
  readGames(text: string): GameRecord[];
  writeGame(g: GameRecord): string;
  /** La posizione come la si copia per gli altri programmi (lo shogi usa lo SFEN); assente = la FEN stessa. */
  shareFen?(fen: string): string;
  /** La posizione per la scacchiera (chessgroundx), se la FEN del gioco non va bene così com'è (dama). */
  boardFen?(fen: string): string;
}
