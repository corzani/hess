import type { Score, Snapshot, Wdl } from './types.ts';

/**
 * Probabilità di vittoria "umana" (0..100, bianco). È la logistica usata da Lichess, tarata su
 * partite fra persone. NON è il WDL del motore, che descrive partite motore contro motore.
 */
export function winPct(s: Score): number {
  if ('mate' in s) return s.mate > 0 ? 100 : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * s.cp)) - 1);
}

/** Stessa cosa, vista da chi ha il tratto. */
export const winPctFor = (s: Score, white: boolean) => (white ? winPct(s) : 100 - winPct(s));

/** L'inverso di winPct: il punteggio che corrisponde a quella probabilità. */
export const scoreOfPct = (pct: number): Score => { const p = Math.min(99.5, Math.max(.5, pct)) / 100; return { cp: Math.round(Math.log(p / (1 - p)) / 0.00368208) }; };

/**
 * I pedoni che Lc0 ricava da una rete Maia sono fuori scala (+4.25 dove Stockfish dà +0.92), la sua previsione di
 * vittoria, patta e sconfitta no: si riparte da quella, così barra, grafico e commenti dicono la stessa cosa.
 */
export function fromForecast(snap: Snapshot): Snapshot {
  const fix = (w: Wdl | undefined, s: Score) => (w ? scoreOfPct((w[0] + w[1] / 2) / 10) : s);
  return { ...snap, lines: snap.lines.map(l => ({ ...l, score: fix(l.wdl, l.score) })), history: snap.history.map(h => ({ ...h, score: fix(snap.lines[0]?.wdl, h.score) })) };
}
/** Per Maia una percentuale (del Bianco), per gli altri i pedoni. */
export const showScore = (s: Score, human: boolean) => (human ? `${Math.round(winPct(s))}%` : fmtScore(s));

/** Nome breve per tabelle e grafico, completo quando due motori accesi si chiamerebbero allo stesso modo o è una Maia. */
export function shortName(e: { id: string; name: string; human: boolean }, all: { id: string; name: string }[]): string {
  const first = (n: string) => n.split(' ')[0];
  return e.human || all.some(o => o.id !== e.id && first(o.name) === first(e.name)) ? e.name : first(e.name);
}

/** Da qui in su (in centesimi) è una vittoria presa dalle tablebase: Stockfish la scrive 20000 meno le semimosse per arrivarci. */
export const TB_CP = 19000;

export function fmtScore(s: Score): string {
  if ('mate' in s) return (s.mate < 0 ? '−' : '') + '#' + Math.abs(s.mate);
  if (Math.abs(s.cp) >= TB_CP) return (s.cp > 0 ? '+' : '−') + 'TB';
  const v = s.cp / 100;
  const a = Math.abs(v);
  if (a < 0.005) return '0.00';
  return (v > 0 ? '+' : '−') + (a >= 100 ? a.toFixed(0) : a >= 10 ? a.toFixed(1) : a.toFixed(2));
}
