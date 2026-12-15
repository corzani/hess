export interface HumanLevel { elo: number; moves: Record<string, number> }

/** Le mosse da mostrare: quelle che almeno un livello gioca davvero, più la migliore del motore. */
export function humanRows(levels: HumanLevel[], best?: string, max = 6): string[] {
  const peak = new Map<string, number>();
  for (const l of levels) for (const [u, p] of Object.entries(l.moves)) peak.set(u, Math.max(peak.get(u) ?? 0, p));
  const common = [...peak].filter(([u, p]) => p >= 5 && u !== best).sort((a, b) => b[1] - a[1]).map(([u]) => u);
  return best ? [best, ...common.slice(0, max - 1)] : common.slice(0, max);
}

/** "il 59%", ma "l'89%" e "lo 0%". */
export const ilPct = (n: number) => (n === 0 ? 'lo ' : n === 1 || n === 8 || n === 11 || (n >= 80 && n < 90) ? "l'" : 'il ') + n + '%';

const top = (l: HumanLevel) => Object.entries(l.moves).reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0] as [string, number])[0];

/** Una frase sola, la più utile: la trappola se c'è, altrimenti quanto è difficile la mossa migliore. */
export function humanNote(levels: HumanLevel[], best: string | undefined, cost: Map<string, number>, san: (u: string) => string): string {
  if (!best || !levels.length) return '';
  const fall = levels.filter(l => (cost.get(top(l)) ?? 0) >= 10);
  if (fall.length) {
    const l = fall.at(-1)!, u = top(l);
    return `Posizione insidiosa: ${fall.length === levels.length && levels.length > 1 ? 'a tutti i livelli' : `a ${l.elo}`} la mossa più giocata è ${san(u)}, che costa ${Math.round(cost.get(u)!)} punti.`;
  }
  const p = (l: HumanLevel) => Math.round(l.moves[best] ?? 0), lo = levels[0], hi = levels.at(-1)!;
  if (levels.length === 1) return `${san(best)} la trova ${ilPct(p(lo))} a ${lo.elo}.`;
  if (levels.every(l => p(l) < 10)) return `${san(best)} è difficile da trovare: meno del 10% a ogni livello.`;
  if (levels.every(l => p(l) >= 70)) return `${san(best)} la trovano quasi tutti, a ogni livello.`;
  return `${san(best)} la trova ${ilPct(p(lo))} a ${lo.elo} e ${ilPct(p(hi))} a ${hi.elo}.`;
}
