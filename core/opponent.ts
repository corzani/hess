import type { Dialect } from '../shared/games/dialect.ts';
import { AuxEngine } from './aux.ts';
import { ENGINES } from './catalog.ts';
import type { Entry } from './registry.ts';
import type { UciProcess } from '#host/process.ts';

/** I limiti di UCI_Elo in Stockfish 17–19 e in Fairy-Stockfish 14 (che li ha tarati sugli scacchi). */
export const SF_ELO = { min: 1320, max: 3190 };
export const FAIRY_ELO = { min: 500, max: 2850 };
/** Chi sa giocare a forza ridotta, e fra quali Elo. */
/** Il programma di una voce del catalogo: Fairy-Stockfish per lo shogi è "fairy". */
const programOf = (source?: string) => source && (ENGINES.find(c => c.id === source)?.same ?? source);
export const strengthOf = (e: Entry) => e.stockfish ? SF_ELO : programOf(e.source) === 'fairy' ? FAIRY_ELO : undefined;
/** Tempo per mossa del computer: basta per giocare bene, e non si aspetta troppo. */
export const MOVE_MS = 1000;

/**
 * Maia dà la probabilità di ogni mossa a quel livello. Per giocare come una persona si estrae a sorte con quei pesi,
 * ma senza le mosse quasi mai giocate (sotto il 5%): sono più rumore della rete che scelte umane.
 */
export function pickHuman(probs: Record<string, number>, rnd = Math.random): string {
  const all = Object.entries(probs).sort((a, b) => b[1] - a[1]);
  if (!all.length) throw new Error('Maia non ha proposto mosse');
  const keep = all.filter(([, p]) => p >= 5);
  const pool = keep.length ? keep : all.slice(0, 1);
  const total = pool.reduce((t, [, p]) => t + p, 0);
  let x = rnd() * total;
  for (const [m, p] of pool) { x -= p; if (x < 0) return m; }
  return pool[pool.length - 1][0];
}

/** Un motore che gioca contro l'utente: un processo suo, così analisi e domande brevi non si mescolano. */
export class EngineOpponent {
  private aux: AuxEngine;
  private set = new WeakSet<UciProcess>();
  private options: Record<string, string>;
  constructor(path: string, args: string[], threads: number, options: Record<string, string>, dialect?: Dialect) {
    this.aux = new AuxEngine(path, args, threads, dialect);
    // Le opzioni scelte dall'utente valgono anche qui (es. la rete di Leela); la forza la decide la partita.
    this.options = Object.fromEntries(Object.entries(options).filter(([k]) => !['UCI_LimitStrength', 'UCI_Elo', 'Threads', 'MultiPV'].includes(k)));
  }
  dispose() { this.aux.dispose(); }

  /** elo: solo se il motore ha limit (vedi strengthOf); assente = piena forza. legal: la mossa in forma standard, o null se non è legale. */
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
      if (!uci) throw new Error(`ha proposto una mossa illegale (${best})`);
      return uci;
    });
  }
}
