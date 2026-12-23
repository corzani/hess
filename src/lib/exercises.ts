import { isGame, variantOf, type GameId, type Rules, type Side } from '../../shared/games/index.ts';
import { winPctFor } from '../../shared/score.ts';
import type { ReviewPoint, Score } from '../../shared/types.ts';
import type { Judged } from './insight.ts';

/**
 * A position to find the move in: best, with the line that follows.
 * box/due: spaced repetition (Leitner): each right answer sends it further away, a wrong one brings it back.
 */
interface Card {
  id: string;
  game: GameId; variant: string | null;
  fen: string; side: Side;
  best: string; line: string[];
  /** where it comes from: the players and the date of the game, or the opening's name */
  from: string;
  box: number; due: number;
}
/**
 * An exercise made from a mistake of one's own game: the position before it, the move played,
 * the better one with the engine's line and its score (White's point of view), and the reply that punished the mistake.
 */
export interface MistakeExercise extends Card { kind: 'mistake'; played: string; score: Score; punish: string[]; glyph: '?' | '??'; loss: number }
/** A position of your opening repertoire: your move there. path: the moves from the start that lead to it. */
export interface RepertoireCard extends Card { kind: 'repertoire'; path: string[] }
export type Exercise = MistakeExercise | RepertoireCard;
const lossOf = (e: Exercise) => (e.kind === 'mistake' ? e.loss : 0);

/** Days after a right answer, by box: the more often right, the longer it rests. */
export const INTERVALS = [1, 3, 7, 16, 35, 75] as const;

/** The local calendar day of a moment: exercises are due by day, not by hour. */
export const dayOf = (ms: number) => Math.floor((ms - new Date(ms).getTimezoneOffset() * 60_000) / 86_400_000);

/** The side of "You" in a game against the computer (in either language), if any. */
export function mySide(headers: Map<string, string>, you: readonly string[]): Side | null {
  if (you.includes(headers.get('White') ?? '')) return 'white';
  if (you.includes(headers.get('Black') ?? '')) return 'black';
  return null;
}

const idOf = (game: GameId, variant: string | null, fen: string, played: string) => `${game}|${variant ?? ''}|${fen}|${played}`;

/**
 * The exercises a reviewed game gives for one side: its mistakes and blunders (not the inaccuracies),
 * where the review knows a better move.
 * line: the main line's nodes (fen, uci), points: the review by ply, as judgeGame read them.
 */
export function fromGame(o: {
  judged: Judged[]; line: { fen: string; uci: string }[]; points: Map<number, ReviewPoint>;
  side: Side; turn: (fen: string) => Side; game: GameId; variant: string | null; from: string; today: number;
}): MistakeExercise[] {
  return o.judged.flatMap(j => {
    const before = o.line[j.ply - 1], at = o.line[j.ply], p = o.points.get(j.ply - 1);
    if ((j.glyph !== '?' && j.glyph !== '??') || !j.best || !before || !at || !p || o.turn(before.fen) !== o.side) return [];
    const alt = p.best === j.best ? { score: p.score, line: p.pv } : p.second?.move === j.best ? { score: p.second.score, line: [j.best] } : null;
    if (!alt) return [];
    return [{
      kind: 'mistake' as const, id: idOf(o.game, o.variant, before.fen, at.uci), game: o.game, variant: o.variant,
      fen: before.fen, side: o.side, played: at.uci, best: j.best, line: alt.line.slice(0, 6), score: alt.score,
      punish: (o.points.get(j.ply)?.pv ?? []).slice(0, 4), glyph: j.glyph, loss: Math.round(j.loss), from: o.from, box: 0, due: o.today,
    }];
  });
}

/**
 * Your repertoire, from a line (the nodes from the start to the position on the board): a card for every position
 * where `side` is to move, with the move of the line. A position already in your repertoire takes the new move;
 * with the same move it keeps its schedule.
 */
export function fromRepertoire(o: { line: { fen: string; uci: string }[]; side: Side; turn: (fen: string) => Side; game: GameId; variant: string | null; from: string; today: number }): RepertoireCard[] {
  const ucis = o.line.slice(1).map(n => n.uci);
  return o.line.slice(0, -1).flatMap((n, i): RepertoireCard[] => {
    const best = ucis[i];
    if (!best || o.turn(n.fen) !== o.side) return [];
    return [{ kind: 'repertoire', id: idOf(o.game, o.variant, n.fen, 'repertoire'), game: o.game, variant: o.variant, fen: n.fen, side: o.side, best, line: ucis.slice(i, i + 6), path: ucis.slice(0, i), from: o.from, box: 0, due: o.today }];
  });
}
/** Adds or updates repertoire cards: a changed move starts again from the first box. Returns how many are new or changed. */
export function addRepertoire(list: Exercise[], cards: RepertoireCard[]): { list: Exercise[]; added: number } {
  const old = new Map(list.map(e => [e.id, e])), changed = cards.filter(c => { const o = old.get(c.id); return !o || o.best !== c.best; });
  const ids = new Set(changed.map(c => c.id));
  return { list: [...list.filter(e => !ids.has(e.id)), ...changed], added: changed.length };
}
/** Removes from your repertoire the positions of a line (a card whose position is on it). */
export function removeRepertoire(list: Exercise[], fens: readonly string[]): Exercise[] {
  const on = new Set(fens);
  return list.filter(e => e.kind !== 'repertoire' || !on.has(e.fen));
}

/** New exercises added to the list; those already there (same position, same move) stay as they are. */
export function addExercises(list: Exercise[], more: Exercise[]): { list: Exercise[]; added: number } {
  const have = new Set(list.map(e => e.id)), fresh = more.filter(e => !have.has(e.id) && have.add(e.id));
  return { list: [...list, ...fresh], added: fresh.length };
}

/** The exercises of a game and variant due by today: the oldest first, then the worst mistakes. */
export const dueOf = (list: Exercise[], game: GameId, variant: string | null, today: number) =>
  list.filter(e => e.game === game && e.variant === variant && e.due <= today).sort((a, b) => a.due - b.due || lossOf(b) - lossOf(a));

/** Without anything due: all the exercises of the game, the soonest due first (extra practice). */
export const allOf = (list: Exercise[], game: GameId, variant: string | null) =>
  list.filter(e => e.game === game && e.variant === variant).sort((a, b) => a.due - b.due || lossOf(b) - lossOf(a));

/** After an answer: right sends it further away, wrong brings it back to tomorrow. */
export function answered<E extends Exercise>(e: E, right: boolean, today: number): E {
  if (!right) return { ...e, box: 0, due: today + 1 };
  const box = Math.min(e.box, INTERVALS.length - 1);
  return { ...e, box: box + 1, due: today + (INTERVALS[box] ?? 75) };
}

/**
 * Is the move an answer? The better move is; the move played in the game is not; another move is
 * if the engine finds it about as good (less than 5 points of winning chances below, short of an inaccuracy).
 * Without the engine's score of the move after it: 'ask'.
 */
export function verdictOf(e: Exercise, move: string, after?: Score): 'right' | 'good' | 'wrong' | 'ask' {
  if (move === e.best) return 'right';
  // In your repertoire only your move counts.
  if (e.kind === 'repertoire' || move === e.played) return 'wrong';
  if (!after) return 'ask';
  const white = e.side === 'white';
  return winPctFor(after, white) >= winPctFor(e.score, white) - 5 ? 'good' : 'wrong';
}

const isScore = (x: unknown): x is Score => typeof x === 'object' && x !== null && (typeof (x as { cp?: unknown }).cp === 'number' || typeof (x as { mate?: unknown }).mate === 'number');
const strings = (x: unknown): x is string[] => Array.isArray(x) && x.every(s => typeof s === 'string');

/** The saved list, read back: exercises not shaped right are dropped, the others kept. */
export function parseExercises(x: unknown): Exercise[] {
  if (!Array.isArray(x)) return [];
  return x.flatMap((e: unknown): Exercise[] => {
    if (typeof e !== 'object' || e === null) return [];
    const r = e as Record<string, unknown>;
    const card = typeof r.id === 'string' && isGame(r.game) && (r.variant === null || typeof r.variant === 'string')
      && typeof r.fen === 'string' && (r.side === 'white' || r.side === 'black') && typeof r.best === 'string'
      && strings(r.line) && typeof r.from === 'string' && typeof r.box === 'number' && typeof r.due === 'number';
    if (!card) return [];
    // Saved before xiangqi and shogi had variants (December 2026): the usual game.
    if (r.variant === null && (r.game === 'xiangqi' || r.game === 'shogi')) e = { ...r, variant: variantOf(r.game)?.id ?? null };
    if (r.kind === 'repertoire') return strings(r.path) ? [e as RepertoireCard] : [];
    // Saved before December 22 2026 without a kind: mistakes.
    const mistake = (r.kind === undefined || r.kind === 'mistake') && typeof r.played === 'string' && isScore(r.score) && strings(r.punish)
      && (r.glyph === '?' || r.glyph === '??') && typeof r.loss === 'number';
    return mistake ? [{ ...(e as MistakeExercise), kind: 'mistake' }] : [];
  });
}

/** A line of moves written for people, with move numbers: "12. Qd2 Nf6 13. Nc3". Stops at the first move that is not legal. */
export function lineText(r: Rules, fen: string, moves: string[]): string {
  const out: string[] = [];
  let at = fen, ply = r.ply(fen);
  for (const [i, u] of moves.entries()) {
    const step = r.play(at, u);
    if (!step) break;
    out.push(`${ply % 2 === 0 ? `${ply / 2 + 1}. ` : i === 0 ? `${(ply + 1) / 2}… ` : ''}${r.show(step.san)}`);
    at = step.fen; ply++;
  }
  return out.join(' ');
}
