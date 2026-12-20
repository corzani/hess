import { isNonEmpty, type NonEmpty } from '../shared/fp.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import { AuxEngine } from './auxengine.ts';
import { ENGINES } from './catalog.ts';
import type { Entry } from './registry.ts';
import type { UciProcess } from '#host/process.ts';
import { t } from '../shared/i18n.ts';

/** The UCI_Elo limits in Stockfish 17–19 and Fairy-Stockfish 14 (which calibrated them on chess). */
export const SF_ELO = { min: 1320, max: 3190 };
export const FAIRY_ELO = { min: 500, max: 2850 };
/** Who can play at reduced strength, and between which Elo. */
/** The program of a catalogue entry: Fairy-Stockfish for shogi is "fairy". */
const programOf = (source?: string) => source && (ENGINES.find(c => c.id === source)?.same ?? source);
export const strengthOf = (e: Entry) => e.stockfish ? SF_ELO : programOf(e.source) === 'fairy' ? FAIRY_ELO : undefined;
/** The computer's time per move: enough to play well, without waiting too long. */
export const MOVE_MS = 1000;

/**
 * Maia gives the probability of each move at that level. To play like a person a move is drawn with those weights,
 * but without the moves almost never played (under 5%): they are more net noise than human choices.
 */
export function pickHuman(probs: Record<string, number>, rnd = Math.random): string {
  const all = Object.entries(probs).sort((a, b) => b[1] - a[1]);
  if (!isNonEmpty(all)) throw new Error(t('MAIA_PROPOSED_NO_MOVES'));
  const keep = all.filter(([, p]) => p >= 5);
  const pool: NonEmpty<[string, number]> = isNonEmpty(keep) ? keep : [all[0]];
  const total = pool.reduce((t, [, p]) => t + p, 0);
  let x = rnd() * total;
  for (const [m, p] of pool) { x -= p; if (x < 0) return m; }
  return (pool.at(-1) ?? pool[0])[0];
}

/** An engine playing against the user: its own process, so analysis and quick queries do not mix. */
export class EngineOpponent {
  private aux: AuxEngine;
  private set = new WeakSet<UciProcess>();
  private options: Record<string, string>;
  constructor(path: string, args: readonly string[], threads: number, options: Record<string, string>, dialect?: Dialect) {
    this.aux = new AuxEngine(path, args, threads, dialect);
    // The user's chosen options apply here too (e.g. Leela's net); the game decides the strength.
    this.options = Object.fromEntries(Object.entries(options).filter(([k]) => !['UCI_LimitStrength', 'UCI_Elo', 'Threads', 'MultiPV'].includes(k)));
  }
  dispose() { this.aux.dispose(); }

  /** elo: only if the engine has limits (see strengthOf); absent = full strength. legal: the move in standard form, or null if illegal. */
  move(fen: string, moves: string[], legal: (uci: string) => string | null, o: { elo?: number; limit?: { min: number; max: number } }): Promise<string> {
    return this.aux.enqueue(async p => {
      if (!this.set.has(p)) { for (const [k, v] of Object.entries(this.options)) p.setOption(k, v); this.set.add(p); }
      if (o.limit) {
        p.setOption('UCI_LimitStrength', o.elo ? 'true' : 'false');
        if (o.elo) p.setOption('UCI_Elo', Math.min(o.limit.max, Math.max(o.limit.min, Math.round(o.elo))));
      }
      p.send(`position fen ${fen}${moves.length ? ' moves ' + moves.join(' ') : ''}`);
      const out = await p.request(`go movetime ${MOVE_MS}`, l => l.startsWith('bestmove'), MOVE_MS + 30_000);
      const best = /^bestmove (\S+)/.exec(out.at(-1)!)?.[1] ?? '';
      const uci = legal(best);
      if (!uci) throw new Error(t('IT_PROPOSED_ILLEGAL_MOVE_MOVE', { move: best }));
      return uci;
    });
  }
}
