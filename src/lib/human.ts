import { isNonEmpty } from '../../shared/fp.ts';
import { getLang, t } from '../../shared/i18n.ts';
export interface HumanLevel { elo: number; moves: Record<string, number> }

/** The moves to show: those that at least one level really plays, plus the engine's best. */
export function humanRows(levels: HumanLevel[], best?: string, max = 6): string[] {
  const peak = new Map<string, number>();
  for (const l of levels) for (const [u, p] of Object.entries(l.moves)) peak.set(u, Math.max(peak.get(u) ?? 0, p));
  const common = [...peak].filter(([u, p]) => p >= 5 && u !== best).sort((a, b) => b[1] - a[1]).map(([u]) => u);
  return best ? [best, ...common.slice(0, max - 1)] : common.slice(0, max);
}

/** Italian percent with its article: "il 59%", but "l'89%" and "lo 0%". */
export const ilPct = (n: number) => (n === 0 ? 'lo ' : n === 1 || n === 8 || n === 11 || (n >= 80 && n < 90) ? "l'" : 'il ') + n + '%';
/** A percentage inside a sentence: "59%", in Italian with its article. */
const pct = (n: number) => (getLang() === 'it' ? ilPct(n) : n + '%');

const top = (l: HumanLevel) => Object.entries(l.moves).reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0] as [string, number])[0];

/** One sentence only, the most useful: the trap if there is one, otherwise how hard the best move is. */
export function humanNote(levels: HumanLevel[], best: string | undefined, cost: Map<string, number>, san: (u: string) => string): string {
  if (!best || !isNonEmpty(levels)) return '';
  const fall = levels.filter(l => (cost.get(top(l)) ?? 0) >= 10);
  if (isNonEmpty(fall)) {
    const l = fall[fall.length - 1] ?? fall[0], u = top(l);
    return t(fall.length === levels.length && levels.length > 1 ? 'TRICKY_POSITION_AT_EVERY_LEVEL' : 'TRICKY_POSITION_AT_ELO_MOST', { elo: l.elo, move: san(u), n: Math.round(cost.get(u) ?? 0) });
  }
  const p = (l: HumanLevel) => Math.round(l.moves[best] ?? 0), lo = levels[0], hi = levels[levels.length - 1] ?? lo;
  if (levels.length === 1) return t('MOVE_IS_FOUND_BY_P', { move: san(best), p: pct(p(lo)), elo: lo.elo });
  if (levels.every(l => p(l) < 10)) return t('MOVE_IS_HARD_TO_FIND', { move: san(best) });
  if (levels.every(l => p(l) >= 70)) return t('MOVE_IS_FOUND_BY_ALMOST', { move: san(best) });
  return t('MOVE_IS_FOUND_BY_P_AT', { move: san(best), p: pct(p(lo)), elo: lo.elo, q: pct(p(hi)), elo2: hi.elo });
}
