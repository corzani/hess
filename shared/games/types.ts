/** What the app must know about a game (chess, xiangqi, shogi…): rules, notation, formats. */

export type GameId = 'chess' | 'xiangqi' | 'shogi' | 'draughts'
  // Lichess chess variants: games of their own (own rules, engines and games), listed under chess
  | 'crazyhouse' | 'atomic' | 'kingofthehill' | '3check' | 'horde' | 'racingkings' | 'antichess'
  // the other Fairy-Stockfish variants (see fairy.ts)
  | import('./fairy.ts').FairyId;
/** The side that moves first is always 'white', even where the colour has another name. */
export type Side = 'white' | 'black';

/** End of the game: who won (null = draw) and why, in a short sentence. */
export interface Ending { winner: Side | null; why: string }
/** A move played: the standard form for engines, the one for people and the position after. */
export interface Step { uci: string; san: string; fen: string }

/** A game read from a file: moves are in the game's notation, with variations. */
export interface RecordNode { san: string; children: RecordNode[]; /** written after the move (the clock, [%clk …]) */ comment?: string }
export interface GameRecord {
  headers: Map<string, string>;
  /** starting position; null if the file gives an invalid one */
  start: string | null;
  moves: RecordNode[];
}

export interface Rules {
  readonly id: GameId;
  /** starting position */
  readonly start: string;
  /** Does the text look like a position (FEN or similar) of this game? */
  isFen(text: string): boolean;
  /** The position in standard form; throws if it is not valid. */
  fen(text: string): string;
  turn(fen: string): Side;
  /** plies played from the start, according to the position's counters */
  ply(fen: string): number;
  /** null if the move is not legal; also accepts alternative forms (e.g. castling "king takes rook"). */
  play(fen: string, uci: string): Step | null;
  /** from squares → to squares, for the board */
  dests(fen: string): Map<string, string[]>;
  /** Pieces to choose from when arriving on `to` (promotion); empty if there is no choice. */
  promotions(fen: string, from: string, to: string): string[];
  /** from and to squares of a move, to highlight them */
  squares(uci: string): [string, string] | null;
  isCheck(fen: string): boolean;
  /** End decided by the position alone (mate, stalemate…). */
  ending(fen: string): Ending | null;
  /** End decided by the whole game: repetitions and move-count rules too. fens[i + 1] = fens[i] after moves[i]. */
  outcome(fens: string[], moves: string[]): Ending | null;
  /** Same position with the other side to move: to ask the engine what the opponent threatens. */
  passTurn(fen: string): string;
  /** Move written for people, as it should be shown (e.g. figurines). */
  show(san: string): string;
  /** Move written for people → standard form; null if it is not legal. */
  fromSan(fen: string, san: string): string | null;
  readGames(text: string): GameRecord[];
  writeGame(g: GameRecord): string;
  /** Could this side still mate, with the material it has? Absent = always. For a fallen flag: if not, it is a draw. */
  canMate?(fen: string, side: Side): boolean;
  /** The position as copied for other programs (shogi uses SFEN); absent = the FEN itself. */
  shareFen?(fen: string): string;
  /** Games where a wall is placed after the move (duck, amazons): the squares it can go to, after from→to (and promotion). */
  walls?(fen: string, from: string, to: string, promo?: string): string[];
  /** The move that passes the turn, where passing is allowed (janggi: the king «moves» onto its own square); null otherwise. */
  pass?(fen: string): string | null;
  /** The position for the board (chessgroundx), if the game's FEN does not fit as it is (draughts). */
  boardFen?(fen: string): string;
}
