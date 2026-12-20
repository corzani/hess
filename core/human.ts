import type { Position } from 'chessops/chess';
import { legalUci } from '../shared/games/chess.ts';
import { AuxEngine } from './auxengine.ts';
import { t } from '../shared/i18n.ts';

/** "info string e1h1  (177 ) N: 0 (+ 0) (P: 34.39%) …": only present with VerboseMoveStats. */
const STAT = /^info string ([a-h][1-8][a-h][1-8][qrbn]?)\s.*\(P:\s*([\d.]+)%\)/;

/**
 * How likely each move is for a person of a given level, according to the Maia nets.
 * One lc0 for every level. Measured on lc0 0.32.1:
 *  - without "ucinewgame" it reuses the previous net's answers, and five levels give identical numbers;
 *  - the default temperature (1.359) flattens the probabilities: Maia is trained with 1;
 *  - the moves from the starting position are needed, not just the FEN: the net also looks at earlier positions.
 */
export class Humans {
  private aux: AuxEngine;
  constructor(path: string, args: readonly string[]) { this.aux = new AuxEngine(path, args, 1); }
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
        const [, move, pct] = STAT.exec(l) ?? [], uci = move && legalUci(pos, move);
        if (uci) out[uci] = Number(pct);
      }
      if (!Object.keys(out).length) throw new Error(t('THIS_VERSION_OF_LEELA_DOES'));
      return out;
    });
  }
}
