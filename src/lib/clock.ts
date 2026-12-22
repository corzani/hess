import { isLichess } from '../../shared/games/lichess.ts';
import type { GameId, Rules, Side } from '../../shared/games/index.ts';
import type { Result } from './play.ts';

/**
 * A time control: seconds for the whole game, seconds added after each move (Fischer), and byoyomi:
 * once the main time is over, every move must be made within byo seconds (shogi). 0 = none.
 */
export interface TimeControl { base: number; inc: number; byo: number }
const fischer = (base: number, inc: number): TimeControl => ({ base, inc, byo: 0 });
const byoyomi = (base: number, byo: number): TimeControl => ({ base, inc: 0, byo });
/** The ones offered when starting a game, by game; null = no clock. Shogi is played with byoyomi. */
const FISCHER: readonly (TimeControl | null)[] = [null, fischer(180, 2), fischer(300, 0), fischer(600, 0), fischer(900, 10), fischer(1800, 0)];
const SHOGI: readonly (TimeControl | null)[] = [null, byoyomi(300, 10), byoyomi(600, 30), byoyomi(1800, 60)];
export const timeControls = (g: GameId) => (g === 'shogi' ? SHOGI : FISCHER);
/** Games with a clock: all those with engines that manage time (not, for now, the other Fairy-Stockfish variants). */
export const hasClock = (g: GameId) => g === 'chess' || isLichess(g) || g === 'xiangqi' || g === 'shogi' || g === 'draughts';
/** "3+2", or "10 min + 30 s" for byoyomi. */
export const tcName = (tc: TimeControl) => (tc.byo ? `${tc.base / 60}′ + ${tc.byo}″` : `${tc.base / 60}+${tc.inc}`);
/** As in the PGN TimeControl header: "180+2" (byoyomi has its own header). */
export const tcHeader = (tc: TimeControl) => `${tc.base}+${tc.inc}`;
export const sameTc = (a: TimeControl | null, b: TimeControl | null) => a === b || (!!a && !!b && a.base === b.base && a.inc === b.inc && a.byo === b.byo);

/**
 * The clock of a game against the computer.
 * moves: each move played with the time its player had left after it (increment included), in ms;
 *   kept with the move itself, so that taking back and changing the line later cannot mix them up.
 * since: when the move in progress began (ms, Date.now()).
 */
export interface Clock { tc: TimeControl; moves: { uci: string; left: number }[]; since: number }

export const newClock = (tc: TimeControl, now: number): Clock => ({ tc, moves: [], since: now });

const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
/** The moves of the line that the clock timed: the common start of the two. */
function timed(c: Clock, line: string[]) {
  let n = 0;
  while (n < c.moves.length && n < line.length && c.moves[n]?.uci === line[n]) n++;
  return c.moves.slice(0, n);
}

/** Time each side had when the move in progress began. first: who moved first in the game. */
export function atTurnStart(c: Clock, line: string[], first: Side): Record<Side, number> {
  const left = { white: c.tc.base * 1000, black: c.tc.base * 1000 };
  timed(c, line).forEach((m, i) => { left[i % 2 === 0 ? first : other(first)] = m.left; });
  return left;
}

/** Time each side has now: the one to move is losing time since the move began. */
export function remaining(c: Clock, line: string[], first: Side, now: number): Record<Side, number> {
  const left = atTurnStart(c, line, first), turn = line.length % 2 === 0 ? first : other(first);
  left[turn] -= Math.max(0, now - c.since);
  return left;
}

/**
 * The line changed: a move more is timed (its player loses the time spent and gains the increment),
 * moves taken back are forgotten, and the next move starts now. The same line again changes nothing.
 */
export function onLine(c: Clock, line: string[], first: Side, now: number): Clock {
  const kept = timed(c, line);
  if (kept.length === line.length && kept.length === c.moves.length) return c;
  if (kept.length === line.length - 1 && kept.length === c.moves.length) {
    const mover = kept.length % 2 === 0 ? first : other(first);
    const left = atTurnStart(c, kept.map(m => m.uci), first)[mover] - Math.max(0, now - c.since) + c.tc.inc * 1000;
    // In byoyomi the main time stays at zero: the period starts again at every move.
    return { ...c, moves: [...kept, { uci: line.at(-1) ?? '', left: c.tc.byo ? Math.max(0, left) : left }], since: now };
  }
  // Taken back, or another line: the clocks go back to how they were after the last move still there.
  return { ...c, moves: kept, since: now };
}

/** Who ran out of time, if anyone: the side to move, when its time reaches zero (with byoyomi, when the period is over too). */
export function flagged(c: Clock, line: string[], first: Side, now: number): Side | null {
  const turn = line.length % 2 === 0 ? first : other(first);
  return remaining(c, line, first, now)[turn] <= -c.tc.byo * 1000 ? turn : null;
}
/** What a clock shows: the main time, or once it is over the byoyomi period left (and that it is byoyomi). */
export function face(tc: TimeControl, ms: number): { ms: number; byo: boolean } {
  return tc.byo && ms <= 0 ? { ms: tc.byo * 1000 + ms, byo: true } : { ms, byo: false };
}

/** Out of time loses, unless the opponent could never mate (then it is a draw), as on Lichess. */
export function timeout(r: Rules, fen: string, loser: Side): Result {
  const winner = other(loser);
  if (r.canMate && !r.canMate(fen, winner)) return { score: '1/2-1/2', why: 'TIME_OUT_INSUFFICIENT_MATERIAL' };
  return { score: winner === 'white' ? '1-0' : '0-1', why: loser === 'white' ? 'WHITE_OUT_OF_TIME' : 'BLACK_OUT_OF_TIME' };
}

/** For the engine's "go": each side's time and increment, in ms. */
export function goTimes(c: Clock, line: string[], first: Side, now: number) {
  const left = remaining(c, line, first, now);
  return { wtime: Math.max(0, Math.round(left.white)), btime: Math.max(0, Math.round(left.black)), winc: c.tc.inc * 1000, binc: c.tc.inc * 1000, ...(c.tc.byo ? { byoyomi: c.tc.byo * 1000 } : {}) };
}

/** As shown on the clock: m:ss, and with tenths under 10 seconds. */
export function showTime(ms: number): string {
  const t = Math.max(0, ms);
  if (t < 10_000) return `0:0${Math.floor(t / 1000)}.${Math.floor((t % 1000) / 100)}`;
  const s = Math.ceil(t / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** The PGN comment of a move, as Lichess writes it: [%clk 0:04:32]. */
export function clk(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `[%clk ${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}]`;
}

/** The clock comment of each move of the line that was timed, in order. */
export const clkComments = (c: Clock, line: string[]) => timed(c, line).map(m => clk(m.left));

/** The clock as saved: with the time already spent on the move in progress, instead of the moment it began. */
export const saveClock = (c: Clock, now: number) => ({ tc: c.tc, moves: c.moves, spent: Math.max(0, now - c.since) });
/** A saved clock, read back: anything not shaped like one is dropped. The move in progress goes on from the time it had spent. */
export function parseClock(x: unknown, now: number): Clock | null {
  if (typeof x !== 'object' || x === null) return null;
  const { tc, moves } = x as { tc?: unknown; moves?: unknown };
  if (typeof tc !== 'object' || tc === null) return null;
  // Saved before byoyomi: none.
  const { base, inc, byo = 0 } = tc as { base?: unknown; inc?: unknown; byo?: unknown };
  if (typeof base !== 'number' || typeof inc !== 'number' || typeof byo !== 'number' || !(base > 0) || !(inc >= 0) || !(byo >= 0)) return null;
  if (!Array.isArray(moves) || !moves.every(m => typeof m?.uci === 'string' && typeof m?.left === 'number')) return null;
  const { spent } = x as { spent?: unknown };
  return { tc: { base, inc, byo }, moves: moves.map(m => ({ uci: m.uci, left: m.left })), since: now - (typeof spent === 'number' && spent > 0 ? spent : 0) };
}
