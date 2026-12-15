import type { Position } from 'chessops/chess';
import { legalUci } from '../shared/games/chess.ts';
import { AuxEngine } from './aux.ts';
import type { UciProcess } from '#host/process.ts';

/** I limiti di UCI_Elo in Stockfish 17–19. */
export const SF_ELO = { min: 1320, max: 3190 };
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
  constructor(path: string, args: string[], threads: number, options: Record<string, string>) {
    this.aux = new AuxEngine(path, args, threads);
    // Le opzioni scelte dall'utente valgono anche qui (es. la rete di Leela); la forza la decide la partita.
    this.options = Object.fromEntries(Object.entries(options).filter(([k]) => !['UCI_LimitStrength', 'UCI_Elo', 'Threads', 'MultiPV'].includes(k)));
  }
  dispose() { this.aux.dispose(); }

  /** elo: solo per Stockfish; assente = piena forza. */
  move(fen: string, moves: string[], pos: Position, o: { elo?: number; stockfish: boolean }): Promise<string> {
    return this.aux.enqueue(async p => {
      if (!this.set.has(p)) { for (const [k, v] of Object.entries(this.options)) p.setOption(k, v); this.set.add(p); }
      if (o.stockfish) {
        p.setOption('UCI_LimitStrength', o.elo ? 'true' : 'false');
        if (o.elo) p.setOption('UCI_Elo', Math.min(SF_ELO.max, Math.max(SF_ELO.min, Math.round(o.elo))));
      }
      p.send(`position fen ${fen}${moves.length ? ' moves ' + moves.join(' ') : ''}`);
      const out = await p.request(`go movetime ${MOVE_MS}`, l => l.startsWith('bestmove'), MOVE_MS + 30_000);
      const best = /^bestmove (\S+)/.exec(out.at(-1)!)?.[1] ?? '';
      const uci = legalUci(pos, best);
      if (!uci) throw new Error(`ha proposto una mossa illegale (${best})`);
      return uci;
    });
  }
}
