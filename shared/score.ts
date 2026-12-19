import { field } from './fp.ts';
import type { Score, Snapshot, Wdl } from './types.ts';

/**
 * "Human" winning chances (0..100, White). It is the logistic curve used by Lichess, calibrated on
 * games between people. It is NOT the engine's WDL, which describes engine-versus-engine games.
 */
export function winPct(s: Score): number {
  if ('mate' in s) return s.mate > 0 ? 100 : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * s.cp)) - 1);
}

/** The same, seen from the side to move. */
export const winPctFor = (s: Score, white: boolean) => (white ? winPct(s) : 100 - winPct(s));

/** The inverse of winPct: the score matching that probability. */
export const scoreOfPct = (pct: number): Score => { const p = Math.min(99.5, Math.max(.5, pct)) / 100; return { cp: Math.round(Math.log(p / (1 - p)) / 0.00368208) }; };

/**
 * The pawns Lc0 derives from a Maia net are off scale (+4.25 where Stockfish gives +0.92), its win, draw and loss
 * forecast is not: we start from that, so bar, chart and comments say the same thing.
 */
export function fromForecast(snap: Snapshot): Snapshot {
  const fix = (w: Wdl | undefined, s: Score) => (w ? scoreOfPct((w[0] + w[1] / 2) / 10) : s);
  return { ...snap, lines: snap.lines.map(l => ({ ...l, score: fix(l.wdl, l.score) })), history: snap.history.map(h => ({ ...h, score: fix(snap.lines[0]?.wdl, h.score) })) };
}
/** For Maia a percentage (for White), for the others pawns. */
export const showScore = (s: Score, human: boolean) => (human ? `${Math.round(winPct(s))}%` : fmtScore(s));

/** Short name for tables and chart, full when two running engines would have the same name or it is a Maia. */
export function shortName(e: { id: string; name: string; human: boolean }, all: { id: string; name: string }[]): string {
  const first = (n: string) => field(n, 0);
  return e.human || all.some(o => o.id !== e.id && first(o.name) === first(e.name)) ? e.name : first(e.name);
}

/** From here up (in centipawns) it is a win taken from the tablebases: Stockfish writes it as 20000 minus the plies to get there. */
export const TB_CP = 19000;

export function fmtScore(s: Score): string {
  if ('mate' in s) return (s.mate < 0 ? '−' : '') + '#' + Math.abs(s.mate);
  if (Math.abs(s.cp) >= TB_CP) return (s.cp > 0 ? '+' : '−') + 'TB';
  const v = s.cp / 100;
  const a = Math.abs(v);
  if (a < 0.005) return '0.00';
  return (v > 0 ? '+' : '−') + (a >= 100 ? a.toFixed(0) : a >= 10 ? a.toFixed(1) : a.toFixed(2));
}
