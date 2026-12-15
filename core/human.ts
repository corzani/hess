import type { Position } from 'chessops/chess';
import { legalUci } from '../shared/games/chess.ts';
import { AuxEngine } from './aux.ts';

/** "info string e1h1  (177 ) N: 0 (+ 0) (P: 34.39%) …": c'è solo con VerboseMoveStats. */
const STAT = /^info string ([a-h][1-8][a-h][1-8][qrbn]?)\s.*\(P:\s*([\d.]+)%\)/;

/**
 * Quanto è probabile ogni mossa per una persona di un certo livello, secondo le reti Maia.
 * Un solo lc0 per tutti i livelli. Misurato su lc0 0.32.1:
 *  - senza "ucinewgame" riusa le risposte della rete precedente, e cinque livelli danno numeri identici;
 *  - la temperatura predefinita (1,359) appiattisce le probabilità: Maia è addestrata con 1;
 *  - servono le mosse dalla posizione iniziale, non solo la FEN: la rete guarda anche le posizioni precedenti.
 */
export class Humans {
  private aux: AuxEngine;
  constructor(path: string, args: string[]) { this.aux = new AuxEngine(path, args, 1); }
  dispose() { this.aux.dispose(); }

  ask(weights: string, fen: string, moves: string[], pos: Position): Promise<Record<string, number>> {
    return this.aux.enqueue(async p => {
      p.setOption('VerboseMoveStats', 'true');
      p.setOption('PolicyTemperature', '1.0');
      p.setOption('WeightsFile', weights);
      p.send('ucinewgame');
      p.send(`position fen ${fen}${moves.length ? ' moves ' + moves.join(' ') : ''}`);
      const out: Record<string, number> = {};
      for (const l of await p.request('go nodes 1', x => x.startsWith('bestmove'), 60_000)) {
        const m = STAT.exec(l), uci = m && legalUci(pos, m[1]);
        if (uci) out[uci] = Number(m[2]);
      }
      if (!Object.keys(out).length) throw new Error('questa versione di Leela non fornisce le probabilità delle mosse');
      return out;
    });
  }
}
