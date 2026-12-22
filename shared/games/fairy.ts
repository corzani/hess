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
  family: 'chess' | 'capablanca' | 'makruk';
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
}

const P = (over: Pieces = {}, drop: string[] = []): Pieces => {
  const out = { ...CHESS, ...over };
  for (const k of drop) delete out[k];
  return out;
};
const HAND_CHESS = ['p', 'n', 'b', 'r', 'q'];
const OLD: Pieces = P({ q: ['FERZ', '-q'], b: ['ALFIL', '-b'] });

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
  { id: 'asean', variant: 'asean', name: 'ASEAN', blurb: 'ASEAN_BLURB', icon: '♗', family: 'makruk', start: 'rnbqkbnr/8/pppppppp/8/8/PPPPPPPP/8/RNBQKBNR w - - 0 1', pieces: P({ q: ['MET', '-q'], b: ['KHON', '-b'] }), look: 'thai' },
  { id: 'aiwok', variant: 'ai-wok', name: 'Ai-wok', blurb: 'AIWOK_BLURB', icon: '♜', family: 'makruk', start: 'rnsaksnr/8/pppppppp/8/8/PPPPPPPP/8/RNSKASNR w - - 0 1', pieces: { ...MAKRUK, a: ['AI_WOK', 'r+n'] }, why: 'COUNTING_RULE', look: 'thai' },
  { id: 'sittuyin', variant: 'sittuyin', name: 'Sittuyin', blurb: 'SITTUYIN_BLURB', icon: '↓', family: 'makruk', start: '8/8/4pppp/pppp4/4PPPP/PPPP4/8/8[KSSFRRNNkssfrrnn] w - - 0 1', pieces: { k: ['KING', 'k'], f: ['GENERAL', '-q'], s: ['ELEPHANT', '-b'], n: ['KNIGHT', 'n'], r: ['ROOK', 'r'], p: ['PAWN', 'p'] }, hand: ['r', 'n', 's', 'f', 'k'], look: 'thai' },
  { id: 'shatranj', variant: 'shatranj', name: 'Shatranj', blurb: 'SHATRANJ_BLURB', icon: '♞', family: 'makruk', start: 'rnbkqbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBKQBNR w - - 0 1', pieces: OLD, why: 'ONLY_KING_IS_LEFT', bare: true, look: 'arab' },
  { id: 'chaturanga', variant: 'chaturanga', name: 'Chaturanga', blurb: 'CHATURANGA_BLURB', icon: '♙', family: 'makruk', start: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1', pieces: OLD, look: 'arab' },
  { id: 'shatar', variant: 'shatar', name: 'Shatar', blurb: 'SHATAR_BLURB', icon: '♖', family: 'makruk', start: 'rnbjkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBJKBNR w - - 0 1', pieces: P({ j: ['BERS', 'r+b'] }, ['q']), look: 'arab' },
  { id: 'courier', variant: 'courier', name: 'Courier', blurb: 'COURIER_BLURB', icon: '♝', family: 'makruk', start: 'rnebmk1wbenr/1ppppp1pppp1/6f5/p5p4p/P5P4P/6F5/1PPPPP1PPPP1/RNEBMK1WBENR w - - 0 1', pieces: P({ e: ['ALFIL', '-b'], b: ['COURIER', 'b'], m: ['MAN', '-k'], w: ['WAZIR', '-r'], f: ['FERZ', '-q'] }, ['q']), why: 'ONLY_KING_IS_LEFT', bare: true, look: 'arab' },
  { id: 'shako', variant: 'shako', name: 'Shako', blurb: 'N10_10_WITH_XIANGQI_CANNON', icon: '炮', family: 'capablanca', start: 'c8c/ernbqkbnre/pppppppppp/10/10/10/10/PPPPPPPPPP/ERNBQKBNRE/C8C w KQkq - 0 1', pieces: P({ c: ['CANNON', '@C'], e: ['ELEPHANT', '@E'] }) },
] as const satisfies readonly FairyDef[];

export type FairyId = (typeof FAIRY)[number]['id'];
export const isFairy = (id: string): id is FairyId => FAIRY.some(v => v.id === id);
export const fairyDef = (id: FairyId): FairyDef => FAIRY.find(v => v.id === id)!;

const SQ = '[a-l](?:10|[1-9])';
/** "e2e4", "b7b8q", "e1g1h" (with a piece coming in), "N@e4" (piece dropped from the hand), "b2b1+" */
const MOVE = new RegExp(`^(?:(${SQ})|([A-Z])@)(${SQ})([a-z+-]?)$`);
const turnOf = (fen: string): Side => (field(fen, 1) === 'b' ? 'black' : 'white');
const legal = (b: Board) => (b.legalMoves() || '').split(' ').filter(Boolean);
const boardPart = (fen: string) => field(fen, 0).replace(/\[.*$/, '');

export function sizeOf(start: string) {
  const ranks = boardPart(start).split('/');
  const files = field(boardPart(start), 0, '/').replace(/\d+/g, n => '.'.repeat(Number(n))).replace(/[+~*]/g, '').length;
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
      if (b.isCheck()) return { winner, why: 'CHECKMATE' };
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
    play(fen, uci) {
      if (!MOVE.test(uci)) return null;
      return withBoard(V, fen, b => {
        if (!legal(b).includes(uci)) return null;
        const san = b.sanMove(uci);
        b.push(uci);
        return { uci, san, fen: b.fen() };
      });
    },
    dests(fen) {
      const out = new Map<string, string[]>();
      for (const m of withBoard(V, fen, legal)) {
        const [, sq, drop, to] = MOVE.exec(m) ?? [];
        if (!to) continue;
        const from = sq ?? `${drop}@`, list = out.get(from) ?? [];
        if (!list.includes(to)) list.push(to);
        out.set(from, list);
      }
      return out;
    },
    /** The choices when arriving on `to`: promotion piece or piece coming in (Seirawan); '' = none. */
    promotions(fen, from, to) {
      const all = withBoard(V, fen, legal).filter(m => m.startsWith(from + to) && MOVE.exec(m)?.[3] === to);
      // First the pieces, then '' (none), if allowed.
      const extra = all.map(m => m.slice((from + to).length)).sort((a, b) => Number(!a) - Number(!b));
      return extra.some(Boolean) ? extra : [];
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

