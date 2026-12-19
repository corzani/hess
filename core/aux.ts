import type { NonEmpty } from '../shared/fp.ts';
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSquare, opposite, parseSquare } from 'chessops/util';
import { setupClone, type Setup } from 'chessops/setup';
import { SquareSet } from 'chessops/squareSet';
import { Tracker, parseInfo } from '../shared/uci.ts';
import type { Score, Snapshot, Xray } from '../shared/types.ts';
import { UciProcess } from '#host/process.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import type { Rules } from '../shared/games/types.ts';

/** The engine was closed on purpose (updated, removed): not an error to show. */
export class Cancelled extends Error {}

/**
 * Static evaluation in pawns, from White's side; null in check. "eval" is not part of UCI: it is Stockfish
 * diagnostics and the format may change, so anything that does not match gives an error instead of random numbers.
 */
export async function staticEval(p: UciProcess, fen: string): Promise<number | null> {
  const out = await p.request(`position fen ${fen}\neval`, l => /^Final evaluation\b/.test(l), 5000);
  const m = /^Final evaluation:?\s+(?:([+-]?\d+(?:\.\d+)?) \(white side\)|(none \(in check\)))/.exec(out.at(-1)!);
  if (!m) throw new Error('unknown "eval" format');
  return m[2] ? null : Number(m[1]);
}

/** A second Stockfish for quick queries, so the main analysis never stops. Reasons it returns are English keys. */
export class AuxEngine {
  private proc: UciProcess | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private path: string;
  private readonly args: readonly string[];
  private threads: number;
  private readonly dialect: Dialect | undefined;
  constructor(path: string, args: readonly string[], threads: number, dialect?: Dialect) { this.path = path; this.args = args; this.threads = threads; this.dialect = dialect; }

  private disposed = false;
  dispose() { this.disposed = true; this.proc?.kill(); this.proc = null; }

  /** One question at a time, starting the engine if needed. */
  enqueue<T>(f: (p: UciProcess) => Promise<T>): Promise<T> {
    const r = this.queue.then(async () => {
      if (this.disposed) throw new Cancelled();
      try {
        // Local copy: dispose() may arrive in the middle of any of these waits.
        let p = this.proc;
        if (!p || p.dead) {
          p = this.proc = new UciProcess(this.path, this.args, this.dialect);
          await p.init();
          p.setOption('Threads', this.threads);
          p.setOption('Hash', 64);
          await p.ready();
        }
        const r = await f(p);
        if (this.disposed) throw new Cancelled(); // closed halfway: the answer comes from a cut-off search
        return r;
      } catch (e) { throw this.disposed ? new Cancelled() : e; }
    });
    this.queue = r.catch(() => {});
    return r;
  }

  search(fen: string, moves: string[], black: boolean, nodes: number, multipv = 1): Promise<Snapshot> {
    return this.enqueue(p => searchOn(p, fen, moves, black, nodes, multipv));
  }

  /** What the opponent would do if it were their turn (null move). */
  async threat(r: Rules, fen: string): Promise<{ pv: NonEmpty<string>; before: Score; after: Score } | string> {
    if (r.isCheck(fen)) return 'IN_CHECK_THREAT_IS_ALREADY';
    let flipped: string;
    try { flipped = r.fen(r.passTurn(fen)); if (r.ending(flipped)) throw new Error(); }
    catch { return 'NO_THREAT_CAN_BE_COMPUTED'; }
    const black = r.turn(fen) === 'black';
    const now = await this.search(fen, [], black, 250_000);
    const then = await this.search(flipped, [], !black, 250_000);
    if (!now.lines[0] || !then.lines[0]) return 'NO_THREAT_CAN_BE_COMPUTED';
    return { pv: then.lines[0].pv, before: now.lines[0].score, after: then.lines[0].score };
  }

  /**
   * What each piece is really worth: it is removed and the search runs again. A short search, not "eval", which depends too
   * much on the side to move (at the start it would give 4.9 to the white queen and 8.8 to the black one) and misses tactics.
   */
  async xray(fen: string, compare = true): Promise<Xray | string> {
    const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
    if (pos.isCheck()) return 'IN_CHECK_PIECE_VALUES_CANNOT';
    return this.enqueue(async p => {
      const values = await pieceValues(p, pos.toSetup(), compare);
      if (typeof values === 'string') return values;
      this.opening ??= await openingValues(p);
      return { ...values, opening: this.opening };
    });
  }
  private opening: Xray['opening'] | null = null;
}

async function searchOn(p: UciProcess, fen: string, moves: string[], black: boolean, nodes: number, multipv = 1): Promise<Snapshot> {
  p.setOption('MultiPV', multipv);
  const tr = new Tracker(black);
  p.send(`position fen ${fen}${moves.length ? ' moves ' + moves.join(' ') : ''}`);
  const out = await p.request(`go nodes ${nodes}`, l => l.startsWith('bestmove'), 60000);
  for (const l of out) { const i = parseInfo(l); if (i) tr.feed(i); }
  tr.finish(out.at(-1)!.split(/\s+/)[1]);
  return tr.snapshot();
}

const VALUE_NODES = 10_000;
/** null if the position is illegal, in check or over: the engine could not answer some of them. */
function legal(s: Setup) {
  const c = Chess.fromSetup(s);
  return c.isErr || c.unwrap().isCheck() || c.unwrap().isEnd() ? null : makeFen(s);
}

async function pieceValues(p: UciProcess, base: Setup, compare: boolean): Promise<Omit<Xray, 'opening'> | string> {
  const look = async (fen: string) => (await searchOn(p, fen, [], base.turn === 'black', VALUE_NODES)).lines[0];
  const fen = legal(base), now = fen && await look(fen);
  if (!fen || !now) return 'EVALUATION_NOT_AVAILABLE';
  if (!('cp' in now.score)) return 'THERE_IS_MATE_IN_SIGHT';
  // "eval" is not UCI: if this version cannot use it, the square comparison is dropped, not the rest.
  const still = compare ? await staticEval(p, fen).catch(() => null) : null;
  const out: Omit<Xray, 'opening'> = { compared: still !== null, values: {}, there: {}, best: now.pv[0], without: {} };
  for (const from of base.board.occupied) {
    const piece = base.board.get(from)!, sign = piece.color === 'white' ? 1 : -1, name = makeSquare(from);
    if (piece.role === 'king') continue;
    const lifted = setupClone(base);
    lifted.board.take(from);
    lifted.castlingRights = lifted.castlingRights.without(from);
    lifted.epSquare = undefined;
    const bare = legal(lifted), line = bare && await look(bare);
    if (!bare || !line) continue; // pinned piece: removing it exposes the king
    out.without[name] = { fen: bare, move: line.pv[0], ...('mate' in line.score ? { mate: Math.abs(line.score.mate) } : {}) };
    // If without the piece there is mate, there is no value in pawns.
    if (!('cp' in line.score)) continue;
    const value = out.values[name] = sign * (now.score.cp - line.score.cp) / 100;
    if (still === null) continue;
    // Same material and same turn, another square: here "eval" is enough, because only the difference counts.
    const other: Record<string, number> = out.there[name] = {};
    for (const to of base.board.occupied.complement()) {
      if (piece.role === 'pawn' && (to < 8 || to > 55)) continue;
      if (piece.role === 'bishop' && SquareSet.lightSquares().has(to) !== SquareSet.lightSquares().has(from)) continue; // it could never get there
      const s = setupClone(lifted);
      s.board.set(to, piece);
      const moved = legal(s), v = moved && await staticEval(p, moved);
      if (typeof v === 'number') other[makeSquare(to)] = value + sign * (v - still);
    }
  }
  return out;
}

/** The yardstick: what each piece type is worth at the start, for this version of the net. */
async function openingValues(p: UciProcess): Promise<Xray['opening']> {
  const base = Chess.default().toSetup(), r = await pieceValues(p, base, false), sum: Record<string, number[]> = {};
  if (typeof r === 'string') return {};
  for (const [sq, v] of Object.entries(r.values)) (sum[base.board.get(parseSquare(sq)!)!.role] ??= []).push(v);
  return Object.fromEntries(Object.entries(sum).map(([role, a]) => [role, a.reduce((x, y) => x + y, 0) / a.length]));
}
