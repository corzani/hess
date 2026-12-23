import { must } from '../fp.ts';
import { chess, chess960Start, random960 } from './chess.ts';
import { draughts } from './draughts.ts';
import { FAIRY, fairyRules, sizeOf, type FairyDef } from './fairy.ts';
import { lichessRules, type LichessId } from './lichess.ts';
import { shogi } from './shogi.ts';
import { xiangqi } from './xiangqi.ts';
import type { GameId, Rules, Side } from './types.ts';

export type { Ending, GameId, GameRecord, RecordNode, Rules, Side, Step } from './types.ts';

/** A variant of a game: same rules and engines but another start, or a game of its own listed under its parent.
 *  Names and blurbs are in English and translated when shown. */
export interface VariantDef {
  id: string;
  name: string;
  blurb: string;
  /** picture on the card */
  icon: string;
  /** heading the variant is listed under, when a game has several groups */
  group: VariantGroup;
  /** position of a new game; absent = the game's own */
  start?: () => string;
  /** the variant is a game of its own (other rules): choosing it opens that game */
  game?: GameId;
}

export type VariantGroup = 'VARIANTS_CLASSIC' | 'VARIANTS_POPULAR' | 'VARIANTS_MORE';

/** The variants in their groups, in order of first appearance: the picker shows one heading per group. */
export function variantGroups(vs: readonly VariantDef[]): { group: VariantGroup; variants: VariantDef[] }[] {
  const out: { group: VariantGroup; variants: VariantDef[] }[] = [];
  for (const v of vs) {
    const g = out.find(o => o.group === v.group);
    if (g) g.variants.push(v); else out.push({ group: v.group, variants: [v] });
  }
  return out;
}

export interface GameDef {
  id: GameId;
  name: string;
  /** one line for the start page */
  blurb: string;
  rules: Rules;
  /** names of the two sides; 'white' moves first */
  sides: Record<Side, string>;
  /** Maia («Who finds it?» and the human-like opponent) exists only for chess */
  maia: boolean;
  /** «Piece values» */
  worth: boolean;
  /** the rules live in ffish: it must be loaded before opening the game */
  ffish?: true;
  /** board shape: files × ranks */
  size: { files: number; ranks: number };
  /** extra rows above and below the board for pieces in hand (shogi): the pieces that can be there, in order */
  hands?: string[];
  /** variants to choose from after the game; the first is the normal one */
  variants?: VariantDef[];
  /** variant of another game: no card of its own at start, it sits among that game's variants */
  parent?: GameId;
  /** pieces in hand to drop back, above and below the board (crazyhouse) */
  pockets?: true;
  /** the start-page card, if different from the game (Capablanca opens «Big chess») */
  card?: { name: string; blurb: string; icon: string };
  /** Fairy-Stockfish variant: ffish rules, its own pieces and names */
  fairy?: FairyDef;
}

/** The Lichess variants, as children of chess; Fairy-Stockfish plays them all. */
const LICHESS_DEFS: { id: LichessId; name: string; blurb: string; icon: string; pockets?: true }[] = [
  { id: 'crazyhouse', name: 'Crazyhouse', blurb: 'CAPTURED_PIECES_GO_TO_WHOEVER', icon: '♘', pockets: true },
  { id: 'atomic', name: 'ATOMIC', blurb: 'EVERY_CAPTURE_BLOWS_UP_PIECES', icon: '✸' },
  { id: 'kingofthehill', name: 'KING_OF_HILL', blurb: 'YOU_ALSO_WIN_BY_BRINGING', icon: '♚' },
  { id: '3check', name: 'THREE_CHECK', blurb: 'YOU_ALSO_WIN_BY_GIVING_CHECK', icon: '+3' },
  { id: 'horde', name: 'HORDE', blurb: 'N36_WHITE_PAWNS_AGAINST_BLACK', icon: '♙' },
  { id: 'racingkings', name: 'RACING_KINGS', blurb: 'FIRST_TO_BRING_KING_TO', icon: '⚑' },
  { id: 'antichess', name: 'ANTICHESS', blurb: 'CAPTURING_IS_COMPULSORY_YOU_WIN_BY_LOSING', icon: '⇅' },
];

/** The names of the two sides, by how the game is drawn. */
const SIDES: Record<NonNullable<FairyDef['board']> | 'chess', Record<Side, string>> = {
  chess: { white: 'WHITE', black: 'BLACK' }, shogi: { white: 'Sente', black: 'Gote' }, xiangqi: { white: 'RED', black: 'BLACK' },
  minixiangqi: { white: 'RED', black: 'BLACK' }, janggi: { white: 'CHO', black: 'HAN' }, othello: { white: 'WHITE', black: 'BLACK' },
};
/** The Fairy-Stockfish variants of a family, as cards among the variants of its game. */
const familyOf = (family: FairyDef['family']): VariantDef[] =>
  FAIRY.filter(v => v.family === family).map(v => ({ id: v.id, name: v.name, blurb: v.blurb, icon: v.icon, group: 'VARIANTS_MORE', game: v.id }));
function fairyGame(v: FairyDef): GameDef {
  return {
    id: v.id as GameId, name: v.name, blurb: v.blurb, rules: fairyRules(v), sides: SIDES[v.board ?? 'chess'], maia: false, worth: false, ffish: true,
    size: sizeOf(v.start), parent: v.family === 'board' ? 'flipello' : v.family, fairy: v, ...(v.hand ? { hands: v.hand } : {}),
  };
}

/** Capablanca leads its own card («Big chess»): it is not a variant of chess there. */
const withoutParent = ({ parent: _, ...g }: GameDef): GameDef => g;
export const GAMES: GameDef[] = [
  { id: 'chess', name: 'CHESS', blurb: 'ANALYSIS_WITH_SEVERAL_ENGINES_GAMES', rules: chess, sides: { white: 'WHITE', black: 'BLACK' }, maia: true, worth: true, size: { files: 8, ranks: 8 },
    variants: [
      { id: 'standard', name: 'STANDARD', blurb: 'USUAL_RULES', icon: '♞', group: 'VARIANTS_CLASSIC' },
      { id: '960', name: 'Fischer Random', blurb: 'CHESS960_PIECES_OF_FIRST_RANK', icon: '⚄', group: 'VARIANTS_CLASSIC', start: () => chess960Start(random960()) },
      ...LICHESS_DEFS.map((v): VariantDef => ({ id: v.id, name: v.name, blurb: v.blurb, icon: v.icon, group: 'VARIANTS_POPULAR', game: v.id })),
      ...familyOf('chess'),
    ] },
  { ...withoutParent(fairyGame(must(FAIRY.find(v => v.id === 'capablanca'), 'capablanca'))), card: { name: 'BIG_CHESS', blurb: 'N10_8_9_9_AND', icon: '♜' },
    variants: familyOf('capablanca').map(({ game, ...v }) => (game === undefined || game === 'capablanca' ? v : { ...v, game })) },
  { ...withoutParent(fairyGame(must(FAIRY.find(v => v.id === 'makruk'), 'makruk'))), card: { name: 'OLD_CHESS', blurb: 'OLD_CHESS_BLURB', icon: '♘' },
    variants: familyOf('makruk').map(({ game, ...v }) => (game === undefined || game === 'makruk' ? v : { ...v, game })) },
  { id: 'xiangqi', name: 'Xiangqi', blurb: 'CHINESE_CHESS_ANALYSIS_AND_GAMES', rules: xiangqi, sides: { white: 'RED', black: 'BLACK' }, maia: false, worth: false, ffish: true, size: { files: 9, ranks: 10 },
    variants: [{ id: 'standard', name: 'STANDARD', blurb: 'USUAL_RULES', icon: '帥', group: 'VARIANTS_CLASSIC' }, ...familyOf('xiangqi')] },
  { id: 'shogi', name: 'Shogi', blurb: 'JAPANESE_CHESS_ANALYSIS_AND_GAMES', rules: shogi, sides: { white: 'Sente', black: 'Gote' }, maia: false, worth: false, ffish: true, size: { files: 9, ranks: 9 }, hands: ['p', 'l', 'n', 's', 'g', 'b', 'r'],
    variants: [{ id: 'standard', name: 'STANDARD', blurb: 'USUAL_RULES', icon: '将', group: 'VARIANTS_CLASSIC' }, ...familyOf('shogi')] },
  ...LICHESS_DEFS.map((v): GameDef => ({
    id: v.id, name: v.name, blurb: v.blurb, rules: lichessRules(v.id), sides: { white: 'WHITE', black: 'BLACK' }, maia: false, worth: false,
    size: { files: 8, ranks: 8 }, parent: 'chess', ...(v.pockets ? { pockets: true as const } : {}),
  })),
  ...FAIRY.filter(v => v.id !== 'capablanca' && v.id !== 'makruk' && v.id !== 'flipello').map(fairyGame),
  { id: 'draughts', name: 'DRAUGHTS', blurb: 'INTERNATIONAL_DRAUGHTS_10_10_ANALYSIS', rules: draughts, sides: { white: 'WHITE', black: 'BLACK' }, maia: false, worth: false, size: { files: 10, ranks: 10 } },
  { ...withoutParent(fairyGame(must(FAIRY.find(v => v.id === 'flipello'), 'flipello'))), card: { name: 'BOARD_GAMES', blurb: 'BOARD_GAMES_BLURB', icon: '◐' },
    variants: familyOf('board').map(({ game, ...v }) => (game === undefined || game === 'flipello' ? v : { ...v, game })) },
];

export const gameDef = (id: GameId): GameDef => must(GAMES.find(g => g.id === id), `game ${id}`);
/** The games with a card of their own at start (variants sit inside their game). */
export const TOP_GAMES = GAMES.filter(g => !g.parent);
/** Played on a chess board (chessground), with its pieces: chess and its variants. */
export const chessBoard = (id: GameId) => id === 'chess' || (gameDef(id).parent === 'chess' && !gameDef(id).fairy);
export const isGame = (id: unknown): id is GameId => GAMES.some(g => g.id === id);
export const rulesFor = (id: GameId): Rules => gameDef(id).rules;
/** The given variant, if the game has it; otherwise the first (null if the game has no variants). */
export const variantOf = (id: GameId, v?: string | null): VariantDef | null => {
  const list = gameDef(id).variants;
  return list ? list.find(x => x.id === v) ?? list[0] ?? null : null;
};
