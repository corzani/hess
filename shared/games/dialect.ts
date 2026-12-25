import { fenAfter, is960, movesFor960, movesFrom960, posOf } from './chess.ts';
import { fromHub, toHub, type HubState } from './hub.ts';
import { fenToSfen, moveFromUsi, moveToUsi } from './usi.ts';
import { attempt, orElse } from '../fp.ts';
import { parseOption } from '../uci.ts';

/**
 * How an engine talks, when not like the app. Applied to the process's incoming and outgoing lines,
 * so analysis, quick queries and opponent need not know anything about it.
 *  - variant: the engine knows several games (Fairy-Stockfish): it is told which with UCI_Variant;
 *  - evalFile: the neural net for that game, a file beside the engine (Fairy-Stockfish's xiangqi net), given as EvalFile;
 *  - ranksFromZero: for xiangqi Pikafish counts ranks from 0 (a0–i9); the app, like Fairy-Stockfish, from 1;
 *  - usi: shogi engine speaking USI (YaneuraOu…): "usi"/"usiok", SFEN positions, squares "7g7f", drops "P*5e",
 *    time with "byoyomi". See shared/games/usi.ts.
 *  - hub: international draughts engine speaking Hub (Scan): see shared/games/hub.ts. Started with the argument "hub".
 * A chess engine (no dialect) gets Fischer Random positions with UCI_Chess960 on and castling
 * written "king takes rook", as the protocol wants; its answers come back in the app's notation.
 */
export interface Dialect { variant?: string; evalFile?: string; ranksFromZero?: boolean; usi?: boolean; hub?: boolean }
/** The options a dialect sets as soon as the engine has introduced itself, in this order. */
export const dialectOptions = (d: Dialect | undefined): [string, string][] => [
  ...(d?.variant ? [['UCI_Variant', d.variant] as [string, string]] : []),
  ...(d?.evalFile ? [['EvalFile', d.evalFile] as [string, string]] : []),
];
/** The variant asked of an engine that does not list it among its UCI_Variant choices (an older Fairy-Stockfish:
 *  14.0.1 knows no duck chess), or null. Such an engine would quietly play chess instead. */
export function missingVariant(d: Dialect | undefined, hello: readonly string[]): string | null {
  const want = d?.variant;
  if (!want) return null;
  const def = hello.map(parseOption).find(o => o?.name === 'UCI_Variant');
  return def?.type === 'combo' && !def.vars.includes(want) ? want : null;
}
/** What a dialect must remember for a process (Hub: whether the engine is ready, the last line). */
export type Talk = HubState & ChessState;
/** Chess: whether UCI_Chess960 is on and, if so, the position the engine is thinking about. */
interface ChessState { c960?: boolean; at?: string }

const isChess = (d: Dialect | undefined) => !d || !(d.variant || d.ranksFromZero || d.usi || d.hub);
function toChess(l: string, st: ChessState): string {
  if (!l.startsWith('position fen ')) return l;
  const w = l.split(' '), at = w.indexOf('moves'), fen = w.slice(2, at < 0 ? undefined : at).join(' ');
  const moves = at < 0 ? [] : w.slice(at + 1);
  // An invalid position is passed on as it is: the engine judges it.
  const c960 = orElse(attempt(() => is960(posOf(fen))), false);
  const out: string[] = [];
  if (c960 !== !!st.c960) { out.push(`setoption name UCI_Chess960 value ${c960}`); st.c960 = c960; }
  if (!c960) { delete st.at; out.push(l); return out.join('\n'); }
  st.at = fenAfter(fen, moves);
  out.push(`position fen ${fen}${moves.length ? ' moves ' + movesFor960(fen, moves).join(' ') : ''}`);
  return out.join('\n');
}
function fromChess(l: string, st: ChessState): string {
  if (!st.c960 || !st.at) return l;
  const w = l.split(' ');
  if (w[0] === 'bestmove') {
    const [best, ponder] = movesFrom960(st.at, [w[1], ...(w[2] === 'ponder' ? [w[3]] : [])].filter(isMove));
    if (best) w[1] = best;
    if (ponder) w[3] = ponder;
    return w.join(' ');
  }
  const i = w.indexOf('pv');
  if (w[0] !== 'info' || i < 0) return l;
  return [...w.slice(0, i + 1), ...movesFrom960(st.at, w.slice(i + 1))].join(' ');
}

const MOVE = /^(?:[a-p]\d{1,2}|\+?[A-Z]@)[a-p]\d{1,2}[a-z+]?$/;
const isMove = (m: string | undefined): m is string => m !== undefined && MOVE.test(m);
const USI_MOVE = /^(?:[1-9][a-i]|[A-Z]\*)[1-9][a-i]\+?$/;
const shift = (uci: string, by: number) => uci.replace(/\d+/g, n => String(Number(n) + by));
/** The moves after a keyword, as long as they are moves. */
function mapAfter(words: string[], key: string, f: (m: string) => string, is = MOVE) {
  const from = words.indexOf(key) + 1;
  if (!from) return;
  for (let i = from, m = words[i]; m !== undefined && is.test(m); m = words[++i]) words[i] = f(m);
}

function toUsi(l: string): string {
  if (l === 'uci') return 'usi';
  if (l === 'ucinewgame') return 'usinewgame';
  const w = l.split(' ');
  if (w[0] === 'position' && w[1] === 'fen') {
    const at = w.indexOf('moves'), fen = w.slice(2, at < 0 ? undefined : at).join(' ');
    const moves = at < 0 ? [] : w.slice(at + 1).map(moveToUsi);
    return `position sfen ${fenToSfen(fen)}${moves.length ? ' moves ' + moves.join(' ') : ''}`;
  }
  if (w[0] === 'go') {
    mapAfter(w, 'searchmoves', moveToUsi);
    // USI has no movetime: the same effect with a "byoyomi" and no time in the bank.
    const i = w.indexOf('movetime');
    if (i >= 0) w.splice(i, 2, 'btime', '0', 'wtime', '0', 'byoyomi', w[i + 1] ?? '0');
    // A clock: in USI "b" is Sente (black), who moves first, the app's white; and increment and byoyomi do not go together.
    else return w.map(x => ({ wtime: 'btime', btime: 'wtime', winc: 'binc', binc: 'winc' })[x] ?? x).join(' ').replace(/ [wb]inc 0\b/g, '');
    return w.join(' ');
  }
  return l;
}
function fromUsi(l: string): string {
  if (l.trim() === 'usiok') return 'uciok';
  if (!(l.startsWith('info ') || l.startsWith('bestmove '))) return l;
  // "bestmove resign" or "win": no move to play.
  if (/^bestmove (resign|win)\b/.test(l)) return 'bestmove (none)';
  const w = l.split(' ');
  for (const k of ['pv', 'currmove', 'refutation', 'bestmove', 'ponder']) mapAfter(w, k, moveFromUsi, USI_MOVE);
  // "score mate +": mate with unknown distance.
  const m = w.indexOf('mate');
  if (m >= 0 && (w[m + 1] === '+' || w[m + 1] === '-')) w[m + 1] = w[m + 1] === '+' ? '99' : '-99';
  return w.join(' ');
}

/** Line the app sends to the engine; empty = nothing to send. */
export function toEngine(d: Dialect | undefined, line: string, talk: Talk = {}): string {
  if (d?.hub) return line.split('\n').map(l => toHub(l, talk)).filter(Boolean).join('\n');
  if (d?.usi) return line.split('\n').map(toUsi).join('\n');
  if (isChess(d)) return line.split('\n').map(l => toChess(l, talk)).join('\n');
  if (!d?.ranksFromZero) return line;
  return line.split('\n').map(l => {
    if (!l.startsWith('position ') && !l.startsWith('go ')) return l;
    const w = l.split(' ');
    mapAfter(w, 'moves', m => shift(m, -1)); mapAfter(w, 'searchmoves', m => shift(m, -1));
    return w.join(' ');
  }).join('\n');
}

/** Line the engine sends to the app. */
export function fromEngine(d: Dialect | undefined, line: string, talk: Talk = {}): string {
  if (d?.hub) return fromHub(line, talk);
  if (d?.usi) return fromUsi(line);
  if (isChess(d)) return fromChess(line, talk);
  if (!d?.ranksFromZero || !(line.startsWith('info ') || line.startsWith('bestmove '))) return line;
  const w = line.split(' ');
  for (const k of ['pv', 'currmove', 'refutation', 'bestmove', 'ponder']) mapAfter(w, k, m => shift(m, 1));
  return w.join(' ');
}
