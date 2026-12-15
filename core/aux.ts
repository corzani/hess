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

/** Il motore è stato chiuso apposta (aggiornato, tolto): non è un errore da mostrare. */
export class Cancelled extends Error {}

/**
 * Valutazione statica in pedoni, lato bianco; null sotto scacco. "eval" non fa parte di UCI: è diagnostica
 * di Stockfish e il formato può cambiare, perciò chi non lo rispetta dà errore invece di numeri a caso.
 */
export async function staticEval(p: UciProcess, fen: string): Promise<number | null> {
  const out = await p.request(`position fen ${fen}\neval`, l => /^Final evaluation\b/.test(l), 5000);
  const m = /^Final evaluation:?\s+(?:([+-]?\d+(?:\.\d+)?) \(white side\)|(none \(in check\)))/.exec(out.at(-1)!);
  if (!m) throw new Error('formato di "eval" sconosciuto');
  return m[2] ? null : Number(m[1]);
}

/** Un secondo Stockfish per le domande brevi, così l'analisi principale non si ferma mai. */
export class AuxEngine {
  private proc: UciProcess | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private path: string;
  private args: string[];
  private threads: number;
  private dialect?: Dialect;
  constructor(path: string, args: string[], threads: number, dialect?: Dialect) { this.path = path; this.args = args; this.threads = threads; this.dialect = dialect; }

  private disposed = false;
  dispose() { this.disposed = true; this.proc?.kill(); this.proc = null; }

  /** Una domanda alla volta, avviando il motore se serve. */
  enqueue<T>(f: (p: UciProcess) => Promise<T>): Promise<T> {
    const r = this.queue.then(async () => {
      if (this.disposed) throw new Cancelled();
      try {
        // Copia locale: dispose() può arrivare in mezzo a una qualsiasi di queste attese.
        let p = this.proc;
        if (!p || p.dead) {
          p = this.proc = new UciProcess(this.path, this.args, this.dialect);
          await p.init();
          p.setOption('Threads', this.threads);
          p.setOption('Hash', 64);
          await p.ready();
        }
        const r = await f(p);
        if (this.disposed) throw new Cancelled(); // chiuso a metà: la risposta è di una ricerca tronca
        return r;
      } catch (e) { throw this.disposed ? new Cancelled() : e; }
    });
    this.queue = r.catch(() => {});
    return r;
  }

  search(fen: string, moves: string[], black: boolean, nodes: number, multipv = 1): Promise<Snapshot> {
    return this.enqueue(p => searchOn(p, fen, moves, black, nodes, multipv));
  }

  /** Cosa farebbe l'avversario se toccasse a lui (mossa nulla). */
  async threat(r: Rules, fen: string): Promise<{ pv: string[]; before: Score; after: Score } | string> {
    if (r.isCheck(fen)) return 'Sotto scacco: la minaccia è già sulla scacchiera.';
    let flipped: string;
    try { flipped = r.fen(r.passTurn(fen)); if (r.ending(flipped)) throw new Error(); }
    catch { return 'Nessuna minaccia calcolabile qui.'; }
    const black = r.turn(fen) === 'black';
    const now = await this.search(fen, [], black, 250_000);
    const then = await this.search(flipped, [], !black, 250_000);
    if (!now.lines[0] || !then.lines[0]) return 'Nessuna minaccia calcolabile qui.';
    return { pv: then.lines[0].pv, before: now.lines[0].score, after: then.lines[0].score };
  }

  /**
   * Quanto vale davvero ogni pezzo: lo si toglie e si cerca di nuovo. Una ricerca breve e non "eval", che dipende troppo
   * da chi muove (a inizio partita darebbe 4,9 alla donna bianca e 8,8 alla nera) e non vede le tattiche.
   */
  async xray(fen: string, compare = true): Promise<Xray | string> {
    const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
    if (pos.isCheck()) return 'Sotto scacco il valore dei pezzi non si può misurare.';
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
/** null se la posizione è illegale, sotto scacco o finita: ad alcune il motore non saprebbe rispondere. */
function legal(s: Setup) {
  const c = Chess.fromSetup(s);
  return c.isErr || c.unwrap().isCheck() || c.unwrap().isEnd() ? null : makeFen(s);
}

async function pieceValues(p: UciProcess, base: Setup, compare: boolean): Promise<Omit<Xray, 'opening'> | string> {
  const look = async (fen: string) => (await searchOn(p, fen, [], base.turn === 'black', VALUE_NODES)).lines[0];
  const fen = legal(base), now = fen && await look(fen);
  if (!fen || !now) return 'Valutazione non disponibile.';
  if (!('cp' in now.score)) return 'C\'è un matto in vista: il valore dei pezzi non conta più.';
  // "eval" non è UCI: se questa versione non lo sa usare si rinuncia al confronto fra case, non al resto.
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
    if (!bare || !line) continue; // pezzo inchiodato: toglierlo espone il re
    out.without[name] = { fen: bare, move: line.pv[0], mate: 'mate' in line.score ? Math.abs(line.score.mate) : undefined };
    // Se senza il pezzo c'è matto non esiste un valore in pedoni.
    if (!('cp' in line.score)) continue;
    const value = out.values[name] = sign * (now.score.cp - line.score.cp) / 100;
    if (still === null) continue;
    // Stesso materiale e stesso turno, altra casa: qui "eval" basta, perché conta solo la differenza.
    const other: Record<string, number> = out.there[name] = {};
    for (const to of base.board.occupied.complement()) {
      if (piece.role === 'pawn' && (to < 8 || to > 55)) continue;
      if (piece.role === 'bishop' && SquareSet.lightSquares().has(to) !== SquareSet.lightSquares().has(from)) continue; // non ci arriverebbe mai
      const s = setupClone(lifted);
      s.board.set(to, piece);
      const moved = legal(s), v = moved && await staticEval(p, moved);
      if (typeof v === 'number') other[makeSquare(to)] = value + sign * (v - still);
    }
  }
  return out;
}

/** Il metro: quanto vale ogni tipo di pezzo a inizio partita, per questa versione della rete. */
async function openingValues(p: UciProcess): Promise<Xray['opening']> {
  const base = Chess.default().toSetup(), r = await pieceValues(p, base, false), sum: Record<string, number[]> = {};
  if (typeof r === 'string') return {};
  for (const [sq, v] of Object.entries(r.values)) (sum[base.board.get(parseSquare(sq)!)!.role] ??= []).push(v);
  return Object.fromEntries(Object.entries(sum).map(([role, a]) => [role, a.reduce((x, y) => x + y, 0) / a.length]));
}
