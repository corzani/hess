import { field } from '../fp.ts';
import { makePgn, Node as PgnNode, ChildNode, type PgnNodeData } from 'chessops/pgn';
import type { Board } from 'ffish-es6';
import { ff, withBoard } from './ffish.ts';
import { readRawGames } from './pgn.ts';
import type { Ending, GameId, GameRecord, RecordNode, Rules, Side } from './types.ts';
import { t, tx } from '../i18n.ts';

/**
 * The other Fairy-Stockfish variants, with ffish's rules: one module for all of them, each one's data in FAIRY.
 * Positions and moves are written as Fairy-Stockfish writes them ("e1g1h" = castling while dropping the hawk on e1,
 * "N@e4" = piece dropped from the hand), so engine and rules speak the same language.
 */

/**
 * How a piece is drawn. Letters are chess pieces (k q r b n p); "b+n" = the first piece with the second one
 * small beside it (the archbishop moves as bishop and knight); "-q" = the piece drawn small (it steps where the big one
 * slides: ferz, alfil); "@X" = a token with the letter X.
 */
export type Art = string;
/** FEN letter → name (English; translated when shown) and drawing. */
export type Pieces = Record<string, [name: string, art: Art]>;
const CHESS: Pieces = { k: ['KING', 'k'], q: ['QUEEN', 'q'], r: ['ROOK', 'r'], b: ['BISHOP', 'b'], n: ['KNIGHT', 'n'], p: ['PAWN', 'p'] };
const ARCH: [string, Art] = ['ARCHBISHOP', 'b+n'], CHANC: [string, Art] = ['CHANCELLOR', 'r+n'];
/**
 * Old and Asian chess: the queen's ancestor (met, ferz) steps one square diagonally and the bishop's (khon, alfil) is short too.
 * With Western pieces they are a small queen and a small bishop; by default each game has its traditional set (`look`).
 */
const MAKRUK: Pieces = { k: ['KING', 'k'], m: ['MET', '-q'], s: ['KHON', '-b'], n: ['KNIGHT', 'n'], r: ['ROOK', 'r'], p: ['PAWN', 'p'] };

export interface FairyDef {
  id: string;
  /** variant name for ffish and Fairy-Stockfish (UCI_Variant) */
  variant: string;
  name: string;
  blurb: string;
  /** picture on the card */
  icon: string;
  /** the game that lists it among its variants */
  family: 'chess' | 'capablanca' | 'makruk' | 'shogi' | 'xiangqi' | 'board';
  /** starting position, as Fairy-Stockfish writes it (checked in the tests) */
  start: string;
  pieces: Pieces;
  /** pieces that can be in hand, in the order they are shown */
  hand?: string[];
  /** why the game ends when the variant's goal is reached (extinction, counted checks…) */
  why?: string;
  /** why it ends when the side to move cannot move (where stalemate is not a draw) */
  stuck?: string;
  /** a bare king (nothing else left) loses: shatranj, courier */
  bare?: boolean;
  /** the traditional set it is drawn with by default (Western pieces on request) */
  look?: 'thai' | 'arab';
  /** how board and pieces are drawn when not as chess: shogi = wooden grid and wedge pieces with the characters in `kanji` */
  board?: 'shogi' | 'xiangqi' | 'janggi' | 'minixiangqi' | 'othello';
  /** xiangqi-style round pieces: chessgroundx role → its character for White (who moves first) and for Black */
  glyphs?: Record<string, [string, string]>;
  /** shogi-style pieces: chessgroundx role ("p", promoted "pp") → its character; the king is 玉 for Sente and 王 for Gote */
  kanji?: Record<string, string>;
  /** ataxx: a new stone is made by «moving» a stone onto a neighbouring square (a drop for the engine) */
  clone?: boolean;
  /** what a wall ("*") looks like: a stone block, a duck, a burnt square */
  wall?: 'duck' | 'burnt';
  /** why it ends when the side to move is checkmated, where that is not a plain loss (misère: being mated wins) */
  mated?: string;
}

const P = (over: Pieces = {}, drop: string[] = []): Pieces => {
  const out = { ...CHESS, ...over };
  for (const k of drop) delete out[k];
  return out;
};
const HAND_CHESS = ['p', 'n', 'b', 'r', 'q'];
const OLD: Pieces = P({ q: ['FERZ', '-q'], b: ['ALFIL', '-b'] });
const AMAZ: [string, Art] = ['AMAZON', 'q+n'], CHAMP: [string, Art] = ['CHAMPION', '@C'], WIZ: [string, Art] = ['WIZARD', '@W'];
const CH8 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
/** Shogi pieces, named and drawn (the chess-like art is used only for names in menus; the board shows the characters). */
const SHOGI: Pieces = { k: ['KING', 'k'], g: ['GOLD', 'g'], s: ['SILVER', 's'], b: ['BISHOP', 'b'], r: ['ROOK', 'r'], p: ['PAWN', 'p'] };
const SHOGI_MORE: Pieces = { l: ['LANCE', 'l'], n: ['KNIGHT', 'n'] };
const pick = (from: Pieces, ...keys: string[]): Pieces => Object.fromEntries(keys.flatMap(k => (from[k] ? [[k, from[k]]] : [])));
/** Xiangqi pieces: chariot, horse, elephant, advisor, general, cannon, soldier; Red (White) has its own characters. */
const XQ_PIECES: Pieces = { r: ['CHARIOT', 'r'], n: ['HORSE', 'n'], b: ['ELEPHANT', 'b'], a: ['ADVISOR', 'q'], k: ['GENERAL', 'k'], c: ['CANNON', '@C'], p: ['SOLDIER', 'p'] };
const XQ_GLYPHS: Record<string, [string, string]> = { r: ['俥', '車'], n: ['傌', '馬'], b: ['相', '象'], a: ['仕', '士'], k: ['帥', '將'], c: ['炮', '砲'], p: ['兵', '卒'] };
/** Janggi: Cho (blue, moves first) and Han (red); the elephant moves differently, the cannon jumps to move too. */
const JANGGI = 'rnba1abnr/4k4/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/4K4/RNBA1ABNR w - - 0 1';
const JANGGI_PIECES: Pieces = XQ_PIECES;
const JANGGI_GLYPHS: Record<string, [string, string]> = { r: ['車', '車'], n: ['馬', '馬'], b: ['象', '象'], a: ['士', '士'], k: ['楚', '漢'], c: ['包', '包'], p: ['卒', '兵'] };
/** Plain stones (Reversi, Ataxx, Clobber…): a white and a black disc. */
const STONES: Pieces = { p: ['STONE', 'o'] };
const KANJI: Record<string, string> = { k: '玉', g: '金', s: '銀', ps: '全', b: '角', pb: '馬', r: '飛', pr: '龍', p: '歩', pp: 'と', l: '香', pl: '杏', n: '桂', pn: '圭' };

export const FAIRY = [
  // 8×8 chess with different rules.
  { id: '5check', variant: '5check', name: 'FIVE_CHECK', blurb: 'YOU_ALSO_WIN_BY_GIVING', icon: '+5', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 5+5 0 1', pieces: CHESS, why: 'FIFTH_CHECK' },
  { id: 'nocastle', variant: 'nocastle', name: 'NO_CASTLING', blurb: 'USUAL_RULES_BUT_THERE_IS', icon: '♜', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1', pieces: CHESS },
  { id: 'armageddon', variant: 'armageddon', name: 'Armageddon', blurb: 'DRAW_COUNTS_AS_WIN_FOR', icon: '⚖︎', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'DRAW_BLACK_WINS', stuck: 'STALEMATE_IS_DRAW_SO_BLACK' },
  { id: 'losers', variant: 'losers', name: 'LOSERS', blurb: 'CAPTURING_IS_COMPULSORY_YOU_WIN', icon: '♔', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'ONLY_KING_IS_LEFT', stuck: 'NO_LEGAL_MOVE_SIDE_TO' },
  { id: 'giveaway', variant: 'giveaway', name: 'Giveaway', blurb: 'LIKE_ANTICHESS_BUT_CASTLING_IS', icon: '⇄', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'GAVE_AWAY_ALL_PIECES', stuck: 'NO_LEGAL_MOVE_SIDE_TO' },
  { id: 'suicide', variant: 'suicide', name: 'SUICIDE', blurb: 'LIKE_ANTICHESS_BUT_WHEN_NOBODY', icon: '⇵', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1', pieces: CHESS, why: 'GAVE_AWAY_ALL_PIECES', stuck: 'NO_LEGAL_MOVE_SIDE_WITH' },
  { id: 'codrus', variant: 'codrus', name: 'Codrus', blurb: 'CAPTURING_IS_COMPULSORY_YOU_WIN_BY', icon: '♕', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'LOST_KING', stuck: 'NO_LEGAL_MOVE_SIDE_TO' },
  { id: 'extinction', variant: 'extinction', name: 'EXTINCTION', blurb: 'KING_CAN_BE_CAPTURED_YOU', icon: '☠︎', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'PIECE_TYPE_IS_EXTINCT' },
  { id: 'kinglet', variant: 'kinglet', name: 'KINGLET', blurb: 'KING_CAN_BE_CAPTURED_AND', icon: '♙', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'ALL_PAWNS_CAPTURED' },
  { id: 'threekings', variant: 'threekings', name: 'THREE_KINGS', blurb: 'THREE_KINGS_EACH_WHICH_CAN', icon: '♚', family: 'chess', start: 'knbqkbnk/pppppppp/8/8/8/8/PPPPPPPP/KNBQKBNK w - - 0 1', pieces: CHESS, why: 'KING_WAS_CAPTURED' },
  { id: 'nocheckatomic', variant: 'nocheckatomic', name: 'ATOMIC_WITHOUT_CHECK', blurb: 'LIKE_ATOMIC_BUT_KING_IS', icon: '✺', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'KING_BLOWN_UP' },
  { id: 'coregal', variant: 'coregal', name: 'COREGAL', blurb: 'QUEEN_COUNTS_AS_SECOND_KING', icon: '♛', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS, why: 'QUEEN_CAPTURED' },
  { id: 'newzealand', variant: 'newzealand', name: 'NEW_ZEALAND', blurb: 'ROOKS_AND_KNIGHTS_MOVE_AS', icon: '♖', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS },
  { id: 'hoppelpoppel', variant: 'hoppelpoppel', name: 'Hoppel-Poppel', blurb: 'BISHOPS_AND_KNIGHTS_MOVE_AS', icon: '♗', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: CHESS },
  { id: 'nightrider', variant: 'nightrider', name: 'NIGHTRIDER', blurb: 'KNIGHT_CAN_REPEAT_ITS_JUMP', icon: '♘', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', pieces: P({ n: ['NIGHTRIDER', 'n+n'] }) },
  { id: 'grasshopper', variant: 'grasshopper', name: 'GRASSHOPPER', blurb: 'EIGHT_GRASSHOPPERS_EACH_THEY_JUMP', icon: '↷', family: 'chess', start: 'rnbqkbnr/gggggggg/pppppppp/8/8/PPPPPPPP/GGGGGGGG/RNBQKBNR w KQkq - 0 1', pieces: P({ g: ['GRASSHOPPER', '@G'] }) },
  { id: 'almost', variant: 'almost', name: 'ALMOST_CHESS', blurb: 'CHANCELLOR_ROOK_PLUS_KNIGHT_INSTEAD', icon: '♜', family: 'chess', start: 'rnbckbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBCKBNR w KQkq - 0 1', pieces: P({ c: CHANC }, ['q']) },
  { id: 'amazon', variant: 'amazon', name: 'AMAZON', blurb: 'QUEEN_ALSO_MOVES_LIKE_KNIGHT', icon: '♛', family: 'chess', start: 'rnbakbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBAKBNR w KQkq - 0 1', pieces: P({ a: ['AMAZON', 'q+n'] }, ['q']) },
  { id: 'chigorin', variant: 'chigorin', name: 'CHIGORIN', blurb: 'WHITE_HAS_FOUR_KNIGHTS_AND', icon: '♞', family: 'chess', start: 'rbbqkbbr/pppppppp/8/8/8/8/PPPPPPPP/RNNCKNNR w KQkq - 0 1', pieces: P({ c: CHANC }) },
  { id: 'knightmate', variant: 'knightmate', name: 'Knightmate', blurb: 'KING_MOVES_LIKE_KNIGHT_INSTEAD', icon: '♞', family: 'chess', start: 'rmbqkbmr/pppppppp/8/8/8/8/PPPPPPPP/RMBQKBMR w KQkq - 0 1', pieces: P({ k: ['KING', 'n+k'], m: ['MAN', 'k'] }, ['n']) },
  { id: 'seirawan', variant: 'seirawan', name: 'Seirawan', blurb: 'HAWK_BISHOP_PLUS_KNIGHT_AND', icon: '✛', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[EHeh] w KQBCDFGkqbcdfg - 0 1', pieces: P({ h: ['HAWK', 'b+n'], e: ['ELEPHANT', 'r+n'] }), hand: ['h', 'e'] },
  { id: 'shouse', variant: 'shouse', name: 'S-House', blurb: 'SEIRAWAN_AND_CRAZYHOUSE_TOGETHER_CAPTURED', icon: '⊞', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[EHeh] w KQBCDFGkqbcdfg - 0 1', pieces: P({ h: ['HAWK', 'b+n'], e: ['ELEPHANT', 'r+n'] }), hand: [...HAND_CHESS, 'h', 'e'] },
  { id: 'loop', variant: 'loop', name: 'Loop', blurb: 'LIKE_CRAZYHOUSE_BUT_PROMOTED_PIECE', icon: '↻', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[] w KQkq - 0 1', pieces: CHESS, hand: HAND_CHESS },
  { id: 'chessgi', variant: 'chessgi', name: 'Chessgi', blurb: 'LIKE_LOOP_AND_PAWNS_CAN', icon: '↺', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[] w KQkq - 0 1', pieces: CHESS, hand: HAND_CHESS },
  { id: 'pocketknight', variant: 'pocketknight', name: 'POCKET_KNIGHT', blurb: 'EXTRA_KNIGHT_IN_HAND_TO', icon: '♘', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR[Nn] w KQkq - 0 1', pieces: CHESS, hand: ['n'] },
  { id: 'placement', variant: 'placement', name: 'PLACEMENT', blurb: 'FIRST_PIECES_ARE_PLACED_IN', icon: '↓', family: 'chess', start: '8/pppppppp/8/8/8/8/PPPPPPPP/8[KQRRBBNNkqrrbbnn] w - - 0 1', pieces: CHESS, hand: ['k', 'q', 'r', 'b', 'n'] },
  { id: 'gardner', variant: 'gardner', name: 'GARDNER_MINICHESS', blurb: 'ON_5_5_BOARD_WITH', icon: '▦', family: 'chess', start: 'rnbqk/ppppp/5/PPPPP/RNBQK w - - 0 1', pieces: CHESS },
  { id: 'losalamos', variant: 'losalamos', name: 'Los Alamos', blurb: 'ON_6_6_BOARD_WITHOUT', icon: '▩', family: 'chess', start: 'rnqknr/pppppp/6/6/PPPPPP/RNQKNR w - - 0 1', pieces: P({}, ['b']) },
  { id: 'duck', variant: 'duck', name: 'DUCK_CHESS', blurb: 'DUCK_BLURB', icon: '⊛', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: CHESS, wall: 'duck', why: 'KING_WAS_CAPTURED' },
  { id: 'atomar', variant: 'atomar', name: 'Atomar', blurb: 'ATOMAR_BLURB', icon: '✹', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: CHESS, why: 'KING_WAS_CAPTURED' },
  { id: 'misere', variant: 'misere', name: 'MISERE', blurb: 'MISERE_BLURB', icon: '♚', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: CHESS, mated: 'CHECKMATED_SO_WINS' },
  { id: 'torpedo', variant: 'torpedo', name: 'Torpedo', blurb: 'TORPEDO_BLURB', icon: '⇈', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: CHESS },
  { id: 'berolina', variant: 'berolina', name: 'Berolina', blurb: 'BEROLINA_BLURB', icon: '⤢', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: CHESS },
  { id: 'pawnsideways', variant: 'pawnsideways', name: 'PAWN_SIDEWAYS', blurb: 'PAWN_SIDEWAYS_BLURB', icon: '⇆', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: CHESS },
  { id: 'pawnback', variant: 'pawnback', name: 'PAWN_BACK', blurb: 'PAWN_BACK_BLURB', icon: '⇅', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: CHESS },
  { id: 'petrified', variant: 'petrified', name: 'PETRIFIED', blurb: 'PETRIFIED_BLURB', icon: '■', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: CHESS, why: 'KING_WAS_CAPTURED' },
  { id: 'legan', variant: 'legan', name: 'Legan', blurb: 'LEGAN_BLURB', icon: '◩', family: 'chess', start: 'knbrp3/bqpp4/npp5/rp1p3P/p3P1PR/5PPN/4PPQB/3PRBNK w - - 0 1', pieces: CHESS },
  { id: 'georgian', variant: 'georgian', name: 'GEORGIAN', blurb: 'GEORGIAN_BLURB', icon: '♛', family: 'chess', start: 'rnbakbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBAKBNR w - - 0 1', pieces: P({ a: AMAZ }, ['q']) },
  { id: 'sortofalmost', variant: 'sortofalmost', name: 'SORT_OF_ALMOST', blurb: 'SORT_OF_ALMOST_BLURB', icon: '♜', family: 'chess', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBCKBNR w KQkq - 0 1', pieces: P({ c: CHANC }) },
  { id: 'paradigm', variant: 'paradigm', name: 'Paradigm', blurb: 'PARADIGM_BLURB', icon: '♝', family: 'chess', start: `${CH8} w KQkq - 0 1`, pieces: P({ b: ['BISHOP', 'b+n'] }) },
  { id: 'perfect', variant: 'perfect', name: 'PERFECT', blurb: 'PERFECT_BLURB', icon: '♛', family: 'chess', start: 'cmqgkbnr/pppppppp/8/8/8/8/PPPPPPPP/CMQGKBNR w KQkq - 0 1', pieces: P({ c: CHANC, m: ARCH, g: AMAZ }) },
  { id: 'dragon', variant: 'dragon', name: 'DRAGON_CHESS', blurb: 'DRAGON_BLURB', icon: '🜂', family: 'chess', start: `${CH8}[Dd] w KQkq - 0 1`, pieces: P({ d: ['DRAGON', 'b+n'] }), hand: ['d'] },
  { id: 'spartan', variant: 'spartan', name: 'SPARTAN', blurb: 'SPARTAN_BLURB', icon: '⛉', family: 'chess', start: 'lgkcckwl/hhhhhhhh/8/8/8/8/PPPPPPPP/RNBQKBNR w KQ - 0 1', pieces: P({ g: ['GENERAL', 'r+k'], w: ['WARLORD', 'b+n'], h: ['HOPLITE', 'p'], l: ['LIEUTENANT', '@L'], c: ['CAPTAIN', '@C'] }) },
  // Chess on bigger boards, with compound pieces.
  { id: 'capablanca', variant: 'capablanca', name: 'Capablanca', blurb: 'N10_8_WITH_ARCHBISHOP_BISHOP', icon: '♜', family: 'capablanca', start: 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR w KQkq - 0 1', pieces: P({ a: ARCH, c: CHANC }) },
  { id: 'capahouse', variant: 'capahouse', name: 'Capahouse', blurb: 'CAPABLANCA_AND_CRAZYHOUSE_TOGETHER_CAPTURED', icon: '♘', family: 'capablanca', start: 'rnabqkbcnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNABQKBCNR[] w KQkq - 0 1', pieces: P({ a: ARCH, c: CHANC }), hand: [...HAND_CHESS, 'a', 'c'] },
  { id: 'gothic', variant: 'gothic', name: 'Gothic', blurb: 'LIKE_CAPABLANCA_WITH_DIFFERENT_SETUP', icon: '✠', family: 'capablanca', start: 'rnbqckabnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNBQCKABNR w KQkq - 0 1', pieces: P({ a: ARCH, c: CHANC }) },
  { id: 'embassy', variant: 'embassy', name: 'Embassy', blurb: 'LIKE_CAPABLANCA_WITH_DIFFERENT_SETUP_AND', icon: '⌂', family: 'capablanca', start: 'rnbqkcabnr/pppppppppp/10/10/10/10/PPPPPPPPPP/RNBQKCABNR w KQkq - 0 1', pieces: P({ a: ARCH, c: CHANC }) },
  { id: 'janus', variant: 'janus', name: 'JANUS', blurb: 'N10_8_WITH_TWO_JANUSES', icon: '♝', family: 'capablanca', start: 'rjnbkqbnjr/pppppppppp/10/10/10/10/PPPPPPPPPP/RJNBKQBNJR w KQkq - 0 1', pieces: P({ j: ['JANUS', 'b+n'] }) },
  { id: 'centaur', variant: 'centaur', name: 'CENTAUR', blurb: 'N10_8_WITH_TWO_CENTAURS', icon: '♞', family: 'capablanca', start: 'rcnbqkbncr/pppppppppp/10/10/10/10/PPPPPPPPPP/RCNBQKBNCR w KQkq - 0 1', pieces: P({ c: ['CENTAUR', 'k+n'] }) },
  { id: 'chancellor', variant: 'chancellor', name: 'CHANCELLOR', blurb: 'N9_9_WITH_CHANCELLOR_ROOK', icon: '♜', family: 'capablanca', start: 'rnbqkcnbr/ppppppppp/9/9/9/9/9/PPPPPPPPP/RNBQKCNBR w KQkq - 0 1', pieces: P({ c: CHANC }) },
  { id: 'modern', variant: 'modern', name: 'MODERN', blurb: 'N9_9_WITH_MINISTER_BISHOP', icon: '♝', family: 'capablanca', start: 'rnbqkmbnr/ppppppppp/9/9/9/9/9/PPPPPPPPP/RNBMKQBNR w KQkq - 0 1', pieces: P({ m: ['MINISTER', 'b+n'] }) },
  { id: 'grand', variant: 'grand', name: 'Grand', blurb: 'N10_10_WITH_ARCHBISHOP_AND', icon: '♛', family: 'capablanca', start: 'r8r/1nbqkcabn1/pppppppppp/10/10/10/10/PPPPPPPPPP/1NBQKCABN1/R8R w - - 0 1', pieces: P({ a: ARCH, c: CHANC }) },
  // Old and Asian chess.
  { id: 'makruk', variant: 'makruk', name: 'Makruk', blurb: 'MAKRUK_BLURB', icon: '♘', family: 'makruk', start: 'rnsmksnr/8/pppppppp/8/8/PPPPPPPP/8/RNSKMSNR w - - 0 1', pieces: MAKRUK, why: 'COUNTING_RULE', look: 'thai' },
  { id: 'makpong', variant: 'makpong', name: 'Makpong', blurb: 'MAKPONG_BLURB', icon: '♚', family: 'makruk', start: 'rnsmksnr/8/pppppppp/8/8/PPPPPPPP/8/RNSKMSNR w - - 0 1', pieces: MAKRUK, why: 'COUNTING_RULE', look: 'thai' },
  { id: 'cambodian', variant: 'cambodian', name: 'CAMBODIAN', blurb: 'CAMBODIAN_BLURB', icon: '♔', family: 'makruk', start: 'rnsmksnr/8/pppppppp/8/8/PPPPPPPP/8/RNSKMSNR w DEde - 0 1', pieces: MAKRUK, why: 'COUNTING_RULE', look: 'thai' },
  { id: 'karouk', variant: 'karouk', name: 'Kar Ouk', blurb: 'KAROUK_BLURB', icon: '+1', family: 'makruk', start: 'rnsmksnr/8/pppppppp/8/8/PPPPPPPP/8/RNSKMSNR w DEde - 1+1 0 1', pieces: MAKRUK, why: 'FIRST_CHECK', look: 'thai' },
  { id: 'asean', variant: 'asean', name: 'ASEAN', blurb: 'ASEAN_BLURB', icon: '♗', family: 'makruk', start: 'rnbqkbnr/8/pppppppp/8/8/PPPPPPPP/8/RNBQKBNR w - - 0 1', pieces: P({ q: ['MET', '-q'], b: ['KHON', '-b'] }), look: 'thai' },
  { id: 'aiwok', variant: 'ai-wok', name: 'Ai-wok', blurb: 'AIWOK_BLURB', icon: '♜', family: 'makruk', start: 'rnsaksnr/8/pppppppp/8/8/PPPPPPPP/8/RNSKASNR w - - 0 1', pieces: { ...MAKRUK, a: ['AI_WOK', 'r+n'] }, why: 'COUNTING_RULE', look: 'thai' },
  { id: 'sittuyin', variant: 'sittuyin', name: 'Sittuyin', blurb: 'SITTUYIN_BLURB', icon: '↓', family: 'makruk', start: '8/8/4pppp/pppp4/4PPPP/PPPP4/8/8[KSSFRRNNkssfrrnn] w - - 0 1', pieces: { k: ['KING', 'k'], f: ['GENERAL', '-q'], s: ['ELEPHANT', '-b'], n: ['KNIGHT', 'n'], r: ['ROOK', 'r'], p: ['PAWN', 'p'] }, hand: ['r', 'n', 's', 'f', 'k'], look: 'thai' },
  { id: 'shatranj', variant: 'shatranj', name: 'Shatranj', blurb: 'SHATRANJ_BLURB', icon: '♞', family: 'makruk', start: 'rnbkqbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBKQBNR w - - 0 1', pieces: OLD, why: 'ONLY_KING_IS_LEFT', bare: true, look: 'arab' },
  { id: 'chaturanga', variant: 'chaturanga', name: 'Chaturanga', blurb: 'CHATURANGA_BLURB', icon: '♙', family: 'makruk', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1', pieces: OLD, look: 'arab' },
  { id: 'shatar', variant: 'shatar', name: 'Shatar', blurb: 'SHATAR_BLURB', icon: '♖', family: 'makruk', start: 'rnbjkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBJKBNR w - - 0 1', pieces: P({ j: ['BERS', 'r+b'] }, ['q']), look: 'arab' },
  { id: 'raazuvaa', variant: 'raazuvaa', name: 'MALDIVIAN', blurb: 'MALDIVIAN_BLURB', icon: '♖', family: 'makruk', start: `${CH8} w - - 0 1`, pieces: CHESS },
  { id: 'courier', variant: 'courier', name: 'Courier', blurb: 'COURIER_BLURB', icon: '♝', family: 'makruk', start: 'rnebmk1wbenr/1ppppp1pppp1/6f5/p5p4p/P5P4P/6F5/1PPPPP1PPPP1/RNEBMK1WBENR w - - 0 1', pieces: P({ e: ['ALFIL', '-b'], b: ['COURIER', 'b'], m: ['MAN', '-k'], w: ['WAZIR', '-r'], f: ['FERZ', '-q'] }, ['q']), why: 'ONLY_KING_IS_LEFT', bare: true, look: 'arab' },
  { id: 'gustav3', variant: 'gustav3', name: 'GUSTAV_III', blurb: 'GUSTAV_III_BLURB', icon: '♛', family: 'capablanca', start: 'arnbqkbnra/*pppppppp*/*8*/*8*/*8*/*8*/*PPPPPPPP*/ARNBQKBNRA w KQkq - 0 1', pieces: P({ a: AMAZ }) },
  { id: 'wolf', variant: 'wolf', name: 'WOLF_CHESS', blurb: 'WOLF_BLURB', icon: '♞', family: 'capablanca', start: 'qwfrbbnk/pssppssp/1pp2pp1/8/8/8/8/1PP2PP1/PSSPPSSP/KNBBRFWQ w - - 0 1', pieces: P({ w: ['WOLF', 'r+n'], f: ['FOX', 'b+n'], s: ['SERGEANT', '@S'], n: ['NIGHTRIDER', 'n+n'], e: ['ELEPHANT', 'q+n'] }) },
  { id: 'troitzky', variant: 'troitzky', name: 'Troitzky', blurb: 'TROITZKY_BLURB', icon: '⬣', family: 'capablanca', start: '****qk****/**rnbbnr**/*pppppppp*/*8*/10/10/*8*/*PPPPPPPP*/**RNBBNR**/****QK**** w - - 0 1', pieces: CHESS },
  { id: 'tencubed', variant: 'tencubed', name: 'Tencubed', blurb: 'TENCUBED_BLURB', icon: '▦', family: 'capablanca', start: '2cwamwc2/1rnbqkbnr1/pppppppppp/10/10/10/10/PPPPPPPPPP/1RNBQKBNR1/2CWAMWC2 w - - 0 1', pieces: P({ a: ARCH, m: CHANC, c: CHAMP, w: WIZ }) },
  { id: 'opulent', variant: 'opulent', name: 'Opulent', blurb: 'OPULENT_BLURB', icon: '♕', family: 'capablanca', start: 'rw6wr/clbnqknbla/pppppppppp/10/10/10/10/PPPPPPPPPP/CLBNQKNBLA/RW6WR w - - 0 1', pieces: P({ a: ARCH, c: CHANC, n: ['KNIGHT', 'n'], w: WIZ, l: ['LION', '@L'] }) },
  { id: 'omicron', variant: 'omicron', name: 'Omicron', blurb: 'OMICRON_BLURB', icon: 'Ο', family: 'capablanca', start: 'w**********w/*crnbqkbnrc*/*pppppppppp*/*10*/*10*/*10*/*10*/*PPPPPPPPPP*/*CRNBQKBNRC*/W**********W w KQkq - 0 1', pieces: P({ c: CHAMP, w: WIZ }) },
  { id: 'shako', variant: 'shako', name: 'Shako', blurb: 'N10_10_WITH_XIANGQI_CANNON', icon: '炮', family: 'capablanca', start: 'c8c/ernbqkbnre/pppppppppp/10/10/10/10/PPPPPPPPPP/ERNBQKBNRE/C8C w KQkq - 0 1', pieces: P({ c: ['CANNON', '@C'], e: ['ELEPHANT', '@E'] }) },
  // The shogi family: drawn as shogi, Sente («white») moves first.
  { id: 'minishogi', variant: 'minishogi', name: 'Minishogi', blurb: 'MINISHOGI_BLURB', icon: '歩', family: 'shogi', start: 'rbsgk/4p/5/P4/KGSBR[] w - - 0 1', pieces: SHOGI, hand: ['p', 's', 'g', 'b', 'r'], board: 'shogi', kanji: KANJI },
  { id: 'kyotoshogi', variant: 'kyotoshogi', name: 'KYOTO_SHOGI', blurb: 'KYOTO_SHOGI_BLURB', icon: '京', family: 'shogi', start: 'p+nks+l/5/5/5/+LSK+NP[] w - - 0 1', pieces: { ...SHOGI, ...pick(SHOGI_MORE, 'l', 'n') }, hand: ['p', 'l', 'n', 's', 'g', 'b', 'r'], board: 'shogi', kanji: { ...KANJI, pp: '飛', ps: '角', pn: '金', pl: '金' } },
  { id: 'micro', variant: 'micro', name: 'MICRO_SHOGI', blurb: 'MICRO_SHOGI_BLURB', icon: '微', family: 'shogi', start: 'kb+r+l/p3/4/3P/+L+RBK[] w - - 0 1', pieces: { ...SHOGI, ...pick(SHOGI_MORE, 'l', 'n') }, hand: ['p', 'l', 'n', 's', 'g', 'b', 'r'], board: 'shogi', kanji: { ...KANJI, pp: '桂', pl: '銀', pb: '金', pr: '金' } },
  { id: 'dobutsu', variant: 'dobutsu', name: 'DOBUTSU', blurb: 'DOBUTSU_BLURB', icon: '獅', family: 'shogi', start: 'gle/1c1/1C1/ELG[] w - - 0 1', pieces: { l: ['LION', 'k'], g: ['GIRAFFE', 'r'], e: ['ELEPHANT', 'b'], c: ['CHICK', 'p'], h: ['HEN', 'g'] }, hand: ['c', 'e', 'g'], board: 'shogi', kanji: { l: '獅', g: '麒', e: '象', c: '雛', pc: '鶏', h: '鶏' }, why: 'LION_CAUGHT_OR_HOME' },
  { id: 'gorogoro', variant: 'gorogoro', name: 'GOROGORO', blurb: 'GOROGORO_BLURB', icon: '銀', family: 'shogi', start: 'sgkgs/5/1ppp1/1PPP1/5/SGKGS[] w - - 0 1', pieces: SHOGI, hand: ['p', 's', 'g'], board: 'shogi', kanji: KANJI },
  { id: 'judkins', variant: 'judkins', name: 'JUDKINS_SHOGI', blurb: 'JUDKINS_SHOGI_BLURB', icon: '桂', family: 'shogi', start: 'rbnsgk/5p/6/6/P5/KGSNBR[] w - - 0 1', pieces: { ...SHOGI, ...pick(SHOGI_MORE, 'n') }, hand: ['p', 'n', 's', 'g', 'b', 'r'], board: 'shogi', kanji: KANJI },
  { id: 'euroshogi', variant: 'euroshogi', name: 'EuroShogi', blurb: 'EUROSHOGI_BLURB', icon: '桂', family: 'shogi', start: '1nbgkgn1/1r4b1/pppppppp/8/8/PPPPPPPP/1B4R1/1NGKGBN1[] w - - 0 1', pieces: { ...SHOGI, ...pick(SHOGI_MORE, 'n') }, hand: ['p', 'n', 'g', 'b', 'r'], board: 'shogi', kanji: KANJI },
  { id: 'torishogi', variant: 'torishogi', name: 'TORI_SHOGI', blurb: 'TORI_SHOGI_BLURB', icon: '鵬', family: 'shogi', start: 'rpckcpl/3f3/sssssss/2s1S2/SSSSSSS/3F3/LPCKCPR[] w - - 0 1', pieces: { k: ['PHOENIX', 'k'], s: ['SWALLOW', 'p'], f: ['FALCON', 'q'], c: ['CRANE', 'b'], l: ['LEFT_QUAIL', 'r'], r: ['RIGHT_QUAIL', 'r'], p: ['PHEASANT', 'n'], g: ['GOOSE', 'g'], e: ['EAGLE', 'q'] }, hand: ['s', 'p', 'c', 'l', 'r', 'f'], board: 'shogi', kanji: { k: '鵬', s: '燕', ps: '鴈', g: '鴈', f: '鷹', pf: '鵰', e: '鵰', c: '鶴', l: '鶉', r: '鶉', p: '雉' } },
  { id: 'yarishogi', variant: 'yarishogi', name: 'YARI_SHOGI', blurb: 'YARI_SHOGI_BLURB', icon: '槍', family: 'shogi', start: 'rnnkbbr/7/ppppppp/7/7/7/PPPPPPP/7/RBBKNNR[] w - - 0 1', pieces: { k: ['KING', 'k'], p: ['PAWN', 'p'], l: ['ROOK', 'r'], n: ['YARI_KNIGHT', 'n'], b: ['YARI_BISHOP', 'b'], r: ['YARI_ROOK', 'r'], g: ['YARI_GOLD', 'g'], s: ['YARI_SILVER', 's'] }, hand: ['p', 'n', 'b', 'r', 'l', 's', 'g'], board: 'shogi', kanji: { k: '玉', p: '歩', pp: '銀', s: '銀', l: '飛', n: '桂', pn: '金', b: '角', pb: '金', g: '金', r: '車', pr: '飛' } },
  { id: 'okisakishogi', variant: 'okisakishogi', name: 'OKISAKI_SHOGI', blurb: 'OKISAKI_SHOGI_BLURB', icon: '后', family: 'shogi', start: 'lnsgkqgsnl/1r6b1/pppppppppp/10/10/10/10/PPPPPPPPPP/1B6R1/LNSGQKGSNL[] w - - 0 1', pieces: { ...SHOGI, l: ['LANCE', 'l'], n: ['KNIGHT', 'n'], q: ['QUEEN', 'q'] }, hand: ['p', 'l', 'n', 's', 'g', 'b', 'r', 'q'], board: 'shogi', kanji: { ...KANJI, l: '香', pl: '杏', n: '馬', pn: '圭', q: '后' } },
  { id: 'checkshogi', variant: 'checkshogi', name: 'CHECK_SHOGI', blurb: 'CHECK_SHOGI_BLURB', icon: '王', family: 'shogi', start: 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL[] w - - 1+1 0 1', pieces: { ...SHOGI, ...pick(SHOGI_MORE, 'l', 'n') }, hand: ['p', 'l', 'n', 's', 'g', 'b', 'r'], board: 'shogi', kanji: KANJI, why: 'FIRST_CHECK' },
  { id: 'shoshogi', variant: 'shoshogi', name: 'SHO_SHOGI', blurb: 'SHO_SHOGI_BLURB', icon: '酔', family: 'shogi', start: 'lnsgkgsnl/1r2e2b1/ppppppppp/9/9/9/PPPPPPPPP/1B2E2R1/LNSGKGSNL w - - 0 1', pieces: { ...SHOGI, ...pick(SHOGI_MORE, 'l', 'n'), e: ['DRUNK_ELEPHANT', 'b'] }, board: 'shogi', kanji: { ...KANJI, e: '酔', pe: '太' }, why: 'KING_WAS_CAPTURED' },
  // The xiangqi family: pieces on the points, as in xiangqi.
  { id: 'janggi', variant: 'janggi', name: 'Janggi', blurb: 'JANGGI_BLURB', icon: '漢', family: 'xiangqi', start: JANGGI, pieces: JANGGI_PIECES, board: 'janggi', glyphs: JANGGI_GLYPHS },
  { id: 'janggimodern', variant: 'janggimodern', name: 'JANGGI_MODERN', blurb: 'JANGGI_MODERN_BLURB', icon: '楚', family: 'xiangqi', start: JANGGI, pieces: JANGGI_PIECES, board: 'janggi', glyphs: JANGGI_GLYPHS },
  { id: 'janggitraditional', variant: 'janggitraditional', name: 'JANGGI_TRADITIONAL', blurb: 'JANGGI_TRADITIONAL_BLURB', icon: '將', family: 'xiangqi', start: JANGGI, pieces: JANGGI_PIECES, board: 'janggi', glyphs: JANGGI_GLYPHS },
  { id: 'janggicasual', variant: 'janggicasual', name: 'JANGGI_CASUAL', blurb: 'JANGGI_CASUAL_BLURB', icon: '兵', family: 'xiangqi', start: JANGGI, pieces: JANGGI_PIECES, board: 'janggi', glyphs: JANGGI_GLYPHS },
  { id: 'manchu', variant: 'manchu', name: 'MANCHU', blurb: 'MANCHU_BLURB', icon: '旗', family: 'xiangqi', start: 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/9/9/M1BAKAB2 w - - 0 1', pieces: { ...XQ_PIECES, m: ['BANNER', 'q'] }, board: 'xiangqi', glyphs: { ...XQ_GLYPHS, m: ['旗', '旗'] } },
  { id: 'minixiangqi', variant: 'minixiangqi', name: 'MINIXIANGQI', blurb: 'MINIXIANGQI_BLURB', icon: '帥', family: 'xiangqi', start: 'rcnkncr/p1ppp1p/7/7/7/P1PPP1P/RCNKNCR w - - 0 1', pieces: XQ_PIECES, board: 'minixiangqi', glyphs: XQ_GLYPHS },
  // Other board games Fairy-Stockfish plays: stones, walls and races.
  { id: 'flipello', variant: 'flipello', name: 'Flipello', blurb: 'FLIPELLO_BLURB', icon: '◐', family: 'board', start: `8/8/8/3pP3/3Pp3/8/8/8[${'P'.repeat(60)}${'p'.repeat(60)}] w - - 0 1`, pieces: STONES, hand: ['p'], board: 'othello', why: 'MORE_STONES' },
  { id: 'flipello10', variant: 'flipello10', name: 'FLIPELLO_10', blurb: 'FLIPELLO_10_BLURB', icon: '◑', family: 'board', start: `10/10/10/10/4pP4/4Pp4/10/10/10/10[${'P'.repeat(96)}${'p'.repeat(96)}] w - - 0 1`, pieces: STONES, hand: ['p'], board: 'othello', why: 'MORE_STONES' },
  { id: 'flipersi', variant: 'flipersi', name: 'Flipersi', blurb: 'FLIPERSI_BLURB', icon: '◒', family: 'board', start: `8/8/8/8/8/8/8/8[${'P'.repeat(32)}${'p'.repeat(32)}] w - - 0 1`, pieces: STONES, hand: ['p'], board: 'othello', why: 'MORE_STONES' },
  { id: 'ataxx', variant: 'ataxx', name: 'Ataxx', blurb: 'ATAXX_BLURB', icon: '⬢', family: 'board', start: 'P5p/7/7/7/7/7/p5P w - - 0 1', pieces: STONES, clone: true, why: 'MORE_STONES' },
  { id: 'amazons', variant: 'amazons', name: 'AMAZONS', blurb: 'AMAZONS_BLURB', icon: '♛', family: 'board', start: '3q2q3/10/10/q8q/10/10/Q8Q/10/10/3Q2Q3 w - - 0 1', pieces: { q: ['QUEEN', 'q'] }, wall: 'burnt', why: 'LAST_MOVE_WINS' },
  { id: 'breakthrough', variant: 'breakthrough', name: 'Breakthrough', blurb: 'BREAKTHROUGH_BLURB', icon: '⇧', family: 'board', start: 'pppppppp/pppppppp/8/8/8/8/PPPPPPPP/PPPPPPPP w - - 0 1', pieces: { p: ['PAWN', 'p'] }, why: 'REACHED_GOAL' },
  { id: 'clobber', variant: 'clobber', name: 'Clobber', blurb: 'CLOBBER_BLURB', icon: '●', family: 'board', start: 'PpPpP/pPpPp/PpPpP/pPpPp/PpPpP/pPpPp w - - 0 1', pieces: STONES, why: 'LAST_MOVE_WINS' },
  { id: 'clobber10', variant: 'clobber10', name: 'CLOBBER_10', blurb: 'CLOBBER_10_BLURB', icon: '○', family: 'board', start: 'PpPpPpPpPp/pPpPpPpPpP/PpPpPpPpPp/pPpPpPpPpP/PpPpPpPpPp/pPpPpPpPpP/PpPpPpPpPp/pPpPpPpPpP/PpPpPpPpPp/pPpPpPpPpP w - - 0 1', pieces: STONES, why: 'LAST_MOVE_WINS' },
  { id: 'isolation', variant: 'isolation', name: 'ISOLATION', blurb: 'ISOLATION_BLURB', icon: '⊡', family: 'board', start: '3p2/6/6/6/6/6/6/2P3 w - - 0 1', pieces: STONES, wall: 'burnt', why: 'LAST_MOVE_WINS' },
  { id: 'isolation7x7', variant: 'isolation7x7', name: 'ISOLATION_7', blurb: 'ISOLATION_7_BLURB', icon: '⊞', family: 'board', start: '3p3/7/7/7/7/7/3P3 w - - 0 1', pieces: STONES, wall: 'burnt', why: 'LAST_MOVE_WINS' },
  { id: 'snailtrail', variant: 'snailtrail', name: 'Snailtrail', blurb: 'SNAILTRAIL_BLURB', icon: '∿', family: 'board', start: '6p/7/7/7/7/7/P6 w - - 0 1', pieces: STONES, wall: 'burnt', why: 'LAST_MOVE_WINS' },
  { id: 'joust', variant: 'joust', name: 'JOUST', blurb: 'JOUST_BLURB', icon: '♘', family: 'board', start: '8/8/8/4n3/3N4/8/8/8 w - - 0 1', pieces: { n: ['KNIGHT', 'n'] }, wall: 'burnt', why: 'LAST_MOVE_WINS' },
  { id: 'jesonmor', variant: 'jesonmor', name: 'Jeson Mor', blurb: 'JESONMOR_BLURB', icon: '♞', family: 'board', start: 'nnnnnnnnn/9/9/9/9/9/9/9/NNNNNNNNN w - - 0 1', pieces: { n: ['KNIGHT', 'n'] }, why: 'REACHED_GOAL' },
  { id: 'foxandhounds', variant: 'fox-and-hounds', name: 'FOX_AND_HOUNDS', blurb: 'FOX_AND_HOUNDS_BLURB', icon: '⋏', family: 'board', start: '1h1h1h1h/8/8/8/8/8/8/4F3 w - - 0 1', pieces: { f: ['FOX', 'n'], h: ['HOUND', 'p'] }, why: 'REACHED_GOAL' },
] as const satisfies readonly FairyDef[];

export type FairyId = (typeof FAIRY)[number]['id'];
export const isFairy = (id: string): id is FairyId => FAIRY.some(v => v.id === id);
export const fairyDef = (id: FairyId): FairyDef => FAIRY.find(v => v.id === id)!;

const SQ = '[a-l](?:10|[1-9])';
/** "e2e4", "b7b8q", "e1g1h" (with a piece coming in), "N@e4" (piece dropped from the hand), "b2b1+",
 *  "e2e4,e4e5" (then a wall placed: the duck moves to e5; an amazon's arrow; a square removed) */
const MOVE = new RegExp(`^(?:(${SQ})|(\\+?[A-Z])@)(${SQ})([a-z+-]?)(?:,(${SQ})(${SQ}))?$`);
const turnOf = (fen: string): Side => (field(fen, 1) === 'b' ? 'black' : 'white');
const legal = (b: Board) => (b.legalMoves() || '').split(' ').filter(Boolean);
const boardPart = (fen: string) => field(fen, 0).replace(/\[.*$/, '');

export function sizeOf(start: string) {
  const ranks = boardPart(start).split('/');
  const files = field(boardPart(start), 0, '/').replace(/\d+/g, n => '.'.repeat(Number(n))).replace(/[+~]/g, '').length;
  return { files, ranks: ranks.length };
}

/** Pieces in hand from the FEN: "[HEhe]" → { white: { h: 1, e: 1 }, black: … }. */
export function handOf(fen: string): Record<Side, Record<string, number>> {
  const out: Record<Side, Record<string, number>> = { white: {}, black: {} };
  for (const c of /\[([^\]]*)\]/.exec(field(fen, 0))?.[1] ?? '') {
    if (!/[a-z]/i.test(c)) continue;
    const side: Side = c === c.toUpperCase() ? 'white' : 'black', r = c.toLowerCase();
    out[side][r] = (out[side][r] ?? 0) + 1;
  }
  return out;
}

/** Does this side have only its king on the board? */
function bareKing(fen: string, side: Side): boolean {
  const mine = boardPart(fen).replace(/[^a-z]/gi, '').split('').filter(c => (c === c.toUpperCase()) === (side === 'white'));
  return mine.length === 1 && mine[0]?.toLowerCase() === 'k';
}

/** Same position with the other side to move (without en passant, which would no longer apply). */
function flip(fen: string) {
  const f = fen.split(' ');
  f[1] = f[1] === 'w' ? 'b' : 'w';
  if (f[3] && new RegExp(`^${SQ}$`).test(f[3])) f[3] = '-';
  return f.join(' ');
}

/** The squares around one, on the board. */
function neighbours(sq: string): string[] {
  const f = sq.charCodeAt(0) - 97, r = Number(sq.slice(1)), out: string[] = [];
  for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) if ((df || dr) && f + df >= 0 && r + dr >= 1) out.push(String.fromCharCode(97 + f + df) + (r + dr));
  return out;
}
/** The pieces of the side to move on the squares around `sq` (ataxx: the stones that can grow onto it). */
function ownNeighbours(fen: string, sq: string): string[] {
  const rows = boardPart(fen).split('/'), white = turnOf(fen) === 'white';
  const at = (s: string) => {
    const row = rows[rows.length - Number(s.slice(1))];
    if (!row) return '';
    let col = 0;
    for (const m of row.matchAll(/(\d+)|([+~]?)([a-zA-Z*])~?/g)) {
      if (m[1]) col += Number(m[1]);
      else { if (col === s.charCodeAt(0) - 97) return m[3] ?? ''; col++; }
    }
    return '';
  };
  return neighbours(sq).filter(s => { const p = at(s); return /[a-z]/i.test(p) && (p === p.toUpperCase()) === white; });
}
/** Ataxx: "g1f1" (a step to a neighbour) is the drop "P@f1". */
function cloneOf(legalMoves: string[], uci: string): string | null {
  const x = MOVE.exec(uci);
  if (!x?.[1] || !x[3] || !neighbours(x[1]).includes(x[3])) return null;
  return legalMoves.find(m => m.endsWith('@' + x[3])) ?? null;
}

export function fairyRules(def: FairyDef): Rules {
  const V = def.variant, size = sizeOf(def.start);
  function valid(text: string): string {
    const fen = text.trim();
    if (boardPart(fen).split('/').length !== size.ranks || ff().validateFen(fen, V) !== 1) throw new Error(t('INVALID_GAME_POSITION', { game: tx(def.name) }));
    return withBoard(V, fen, b => b.fen());
  }
  /** End decided by the position alone: mate, stalemate or the variant's goal reached. */
  function positionEnd(b: Board, turn: Side): Ending | null {
    if (!b.isGameOver(false)) return null;
    const r = b.result(false), winner: Side | null = r === '1-0' ? 'white' : r === '0-1' ? 'black' : null;
    if (!legal(b).length) {
      // Variant goal reached (fifth check, a piece type extinct…): ffish gives no moves to either side.
      // Mate and stalemate, instead, concern only the side to move.
      // Checks to give ("0+5") count only for whoever has used them up: there the counter is enough.
      const counted = /^(0\+\d+|\d+\+0)$/.test(b.fen().split(' ').find(x => x.includes('+') && !x.includes('/')) ?? '');
      if (counted || !withBoard(V, flip(b.fen()), x => legal(x).length)) return { winner, why: def.why ?? 'END_BY_VARIANTS_RULES' };
      if (def.bare && winner && bareKing(b.fen(), winner === 'white' ? 'black' : 'white')) return { winner, why: 'ONLY_KING_IS_LEFT' };
      if (b.isCheck()) return { winner, why: def.mated ?? 'CHECKMATE' };
      return { winner, why: winner === null ? 'STALEMATE' : def.stuck ?? (winner === turn ? 'NO_LEGAL_MOVE_SIDE_TO' : 'NO_LEGAL_MOVE_SIDE_TO_MOVE') };
    }
    if (winner === null && b.isInsufficientMaterial()) return { winner, why: 'INSUFFICIENT_MATERIAL_TO_WIN' };
    return { winner, why: def.why ?? 'END_BY_VARIANTS_RULES' };
  }
  const rules: Rules = {
    id: def.id as GameId,
    start: def.start,
    isFen: text => !text.includes('\n') && /^[\w+~*/]+(\[[A-Za-z+~-]*\])? [wb]( |$)/.test(text.trim()) && boardPart(text.trim()).split('/').length === size.ranks,
    fen: valid,
    turn: turnOf,
    ply(fen) {
      const f = fen.split(' '), full = Number(f.at(-1)) || 1;
      return (full - 1) * 2 + (f[1] === 'b' ? 1 : 0);
    },
    play(fen, uci0) {
      if (!MOVE.test(uci0)) return null;
      return withBoard(V, fen, b => {
        const all = legal(b);
        // Ataxx: a step onto a neighbouring square is a new stone dropped there ("g1f1" → "P@f1").
        const uci = all.includes(uci0) ? uci0 : def.clone ? cloneOf(all, uci0) : null;
        if (!uci) return null;
        // ffish writes a promoted drop with the promoted piece ("G@c3"), the same for two different pieces in hand
        // (Kyoto: lance and knight): written as the engine writes it ("+N@c3"), with the check mark, it reads back the same.
        const san0 = b.sanMove(uci), san = uci.startsWith('+') ? uci + (/[+#]$/.exec(san0)?.[0] ?? '') : san0;
        b.push(uci);
        return { uci, san, fen: b.fen() };
      });
    },
    pass: fen => withBoard(V, fen, legal).find(m => { const [, sq, , to, x] = MOVE.exec(m) ?? []; return sq !== undefined && sq === to && !x; }) ?? null,
    dests(fen) {
      const out = new Map<string, string[]>(), all = withBoard(V, fen, legal);
      // Ataxx: the new stone is placed by moving a stone one square: each stone gets its empty neighbours as destinations.
      if (def.clone) for (const m of all) {
        const to = /^[A-Z]@(.+)$/.exec(m)?.[1];
        if (!to) continue;
        for (const from of ownNeighbours(fen, to)) { const list = out.get(from) ?? []; if (!list.includes(to)) list.push(to); out.set(from, list); }
      }
      for (const m of all) {
        if (def.clone && m.includes('@')) continue;
        const [, sq, drop, to] = MOVE.exec(m) ?? [];
        // A piece «moving» onto its own square passes the turn: a button, not a move on the board.
        if (!to || sq === to) continue;
        // A drop of the promoted side (+L@e1) starts from the same piece in hand.
        const from = sq ?? `${(drop ?? '').replace('+', '')}@`, list = out.get(from) ?? [];
        if (!list.includes(to)) list.push(to);
        out.set(from, list);
      }
      return out;
    },
    /** The choices when arriving on `to`: promotion piece or piece coming in (Seirawan); '' = none. */
    promotions(fen, from, to) {
      // Kyoto and micro shogi: a piece from the hand may also go down promoted ("+L@e1"): asked as a promotion, '+'.
      if (from.endsWith('@')) {
        const moves = withBoard(V, fen, legal), up = moves.includes(`+${from}${to}`);
        return up ? (moves.includes(from + to) ? ['+', ''] : ['+']) : [];
      }
      const all = withBoard(V, fen, legal).filter(m => m.startsWith(from + to) && MOVE.exec(m)?.[3] === to);
      // First the pieces, then '' (none), if allowed; the wall placed after the move does not count here.
      const extra = [...new Set(all.map(m => (MOVE.exec(m)?.[4] ?? '')))].sort((a, b) => Number(!a) - Number(!b));
      return extra.some(Boolean) ? extra : [];
    },
    walls(fen, from, to, promo = '') {
      return withBoard(V, fen, legal).flatMap(m => {
        const x = MOVE.exec(m);
        return x && x[1] === from && x[3] === to && (x[4] ?? '') === promo && x[6] ? [x[6]] : [];
      });
    },
    squares(uci) { const [, from, , to] = MOVE.exec(uci) ?? []; return to ? [from ?? to, to] : null; },
    isCheck: fen => withBoard(V, fen, b => b.isCheck()),
    ending: fen => withBoard(V, fen, b => positionEnd(b, turnOf(fen))),
    outcome(fens, moves) {
      const last = fens.at(-1)!;
      return withBoard(V, fens[0], b => {
        if (moves.length) b.pushMoves(moves.join(' '));
        const end = positionEnd(b, turnOf(last));
        if (end || !b.isGameOver(true)) return end;
        const r = b.result(true), winner: Side | null = r === '1-0' ? 'white' : r === '0-1' ? 'black' : null;
        const key = (f: string) => f.split(' ').slice(0, -2).join(' ');
        if (fens.filter(f => key(f) === key(last)).length >= 3) return { winner, why: winner ? 'REPETITION' : 'THREEFOLD_REPETITION' };
        if (b.halfmoveClock() >= 100) return { winner, why: 'N50_MOVE_RULE' };
        return { winner, why: def.why ?? 'END_BY_VARIANTS_RULES' };
      });
    },
    passTurn: flip,
    show: san => san,
    fromSan(fen, san) {
      if (rules.play(fen, san)) return san;
      // A drop as written above ("+N@c3+", "N@c3#"): the move without its check mark.
      const bare = san.replace(/[+#]$/, '');
      if (bare.includes('@') && rules.play(fen, bare)) return bare;
      return withBoard(V, fen, b => (b.pushSan(san) ? b.moveStack().split(' ').at(-1)! : null));
    },
    readGames: text => readRawGames(text, def.start, valid),
    writeGame(g: GameRecord) {
      const moves = new PgnNode<PgnNodeData>();
      const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
        for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c.children, n); }
      };
      copy(g.moves, moves);
      const headers = new Map(g.headers);
      headers.set('Variant', V);
      if (g.start && g.start !== def.start) { headers.set('SetUp', '1'); headers.set('FEN', g.start); } else { headers.delete('SetUp'); headers.delete('FEN'); }
      return makePgn({ headers, moves });
    },
  };
  return rules;
}

