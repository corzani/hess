import type { HistoryPoint, ReviewPoint, Score, Snapshot } from '../../shared/types.ts';
import { defined } from '../../shared/fp.ts';
import { winPctFor } from '../../shared/score.ts';
import type { Rules } from '../../shared/games/index.ts';
import { nameOf, walkPv } from './tree.ts';
import { TB_CP, fmtScore } from '../../shared/score.ts';
import { t, tx, type Key } from '../../shared/i18n.ts';

export type Tone = 'plain' | 'good' | 'warn' | 'bad';
export interface Insight { tone: Tone; text: string }

const pts = (n: number) => t(Math.round(n) === 1 ? 'N_POINT' : 'N_POINTS', { n: Math.round(n) });

/** Turns the main engine's numbers into sentences. Only things the data really says.
 *  `decided`: the tablebases already gave the exact result, so moves of the same value changing places is not indecision. */
export function insights(r: Rules, fen: string, snap: Snapshot | undefined, everyone: { name: string; snap: Snapshot; human?: boolean }[],
  check?: { score: Score; reply: string[] }, decided = false): Insight[] {
  const out: Insight[] = [];
  const [top, second] = snap?.lines ?? [];
  if (!snap || !top) return out;
  const white = r.turn(fen) === 'white';
  const wp = (s: Score) => winPctFor(s, white);
  const san = (u: string) => nameOf(r, fen, u);
  const best = san(top.pv[0]);

  const failed = !!check && refuted(top.score, check.score, white);
  if (failed) {
    const reply = walkPv(r, fen, 0, [top.pv[0], ...check.reply], 2)[1];
    const what = 'mate' in check.score ? t('MATE_IN_N', { n: Math.abs(check.score.mate) }) : t('ACTUALLY_SCORE', { score: fmtScore(check.score) });
    out.push({ tone: 'bad', text: t('CROSS_CHECK_FAILED_MOVE_LOSES', { move: best, reply: reply ? r.show(reply.san) : '?', what }) });
  }
  const deepest = snap.history.reduce<HistoryPoint | undefined>((a, p) => (!a || p.depth > a.depth ? p : a), undefined);
  if (snap.bestmove && deepest && deepest.move !== top.pv[0] && deepest.depth >= top.depth + 4)
    out.push({ tone: 'warn', text: t('IT_FINISHED_WITH_DEPTH_DEPTH', { depth: top.depth, deeper: deepest.depth, move: san(deepest.move) }) });

  if ('mate' in top.score) {
    const n = Math.abs(top.score.mate), mine = top.score.mate > 0 === white;
    out.push(mine ? { tone: 'good', text: t('MOVE_MATES_IN_N', { move: best, n }) } : { tone: 'bad', text: t('MATED_IN_N_MOVE_HOLDS', { move: best, n }) });
  } else if (second && !failed) {
    const gap = wp(top.score) - wp(second.score);
    const close = snap.lines.filter(l => wp(top.score) - wp(l.score) <= 2);
    if (gap >= 10) out.push({ tone: 'warn', text: t('ONLY_MOVE_MOVE_WITH_OTHER', { move: best, other: san(second.pv[0]), pts: pts(gap) }) });
    else if (close.length >= 3) out.push({ tone: 'plain', text: t('N_MOVES_ALMOST_EQUAL_MOVES', { n: close.length, moves: close.map(l => san(l.pv[0])).join(', ') }) });
    else if (gap >= 4) out.push({ tone: 'plain', text: t('MOVE_IS_BETTER_BY_PTS', { move: best, pts: pts(gap), other: san(second.pv[0]) }) });
  }

  if (top.probe && !snap.bestmove) {
    if (top.probe.move !== top.pv[0]) out.push({ tone: 'warn', text: t('ABOUT_TO_CHANGE_ITS_MIND', { move: san(top.probe.move), best }) });
    else {
      const up = top.probe.bound === 'lower' === white;
      out.push({ tone: up ? 'good' : 'warn', text: t(up ? 'MOVE_IS_GETTING_BETTER_AT' : 'MOVE_IS_GETTING_WORSE_AT', { move: best, depth: top.probe.depth }) });
    }
  }
  if (snap.bestmove && snap.bestmove !== top.pv[0])
    out.push({ tone: 'warn', text: t('IT_CHOSE_MOVE_AT_LAST', { move: san(snap.bestmove) }) });

  const late = snap.history.filter(p => p.t >= Math.max(300, snap.time * 0.1));
  let flips = 0;
  late.forEach((p, i) => { if (i && p.move !== late[i - 1]?.move) flips++; });
  if (flips >= 3 && !decided) out.push({ tone: 'warn', text: t('UNDECIDED_IT_CHANGED_MOVE_N', { n: flips }) });

  // Maia nets do not say what is best but what a person would do: they do not count as disagreement.
  const others = everyone.filter(o => !o.human);
  for (const o of everyone) {
    const first = o.snap.lines[0];
    if (!o.human || !first) continue;
    const m = o.snap.bestmove ?? first.pv[0];
    out.push(m === top.pv[0] ? { tone: 'plain', text: t('NAME_WOULD_FIND_IT', { name: o.name }) } : { tone: 'warn', text: t('NAME_WOULD_PLAY_MOVE', { name: o.name, move: san(m) }) });
  }
  const dissent = others.flatMap(o => { const m = o.snap.lines[0]?.pv[0]; return m && m !== top.pv[0] ? [{ name: o.name, move: m }] : []; });
  if (dissent.length) out.push({ tone: 'plain', text: dissent.map(o => t('NAME_PREFERS_MOVE', { name: o.name, move: san(o.move) })).join('; ') + '.' });
  else if (others.filter(o => o.snap.lines[0]).length) out.push({ tone: 'good', text: t('ALL_ENGINES_AGREE_ON_MOVE', { move: best }) });
  return out;
}

/** The exact result in chess, when the position is in the installed tablebases (men pieces) and the engine used them. */
export function tbVerdict(fen: string, snap: Snapshot | undefined, men: number, sides: { white: string; black: string }): Insight | null {
  const top = snap?.lines[0];
  if (!men || !top || !snap.tbhits) return null;
  const [board = '', , castling] = fen.split(' ');
  if (castling !== '-' || (board.match(/[a-z]/gi)?.length ?? 0) > men) return null;
  const s = top.score;
  const w = 'mate' in s ? Math.sign(s.mate) : Math.abs(s.cp) >= TB_CP ? Math.sign(s.cp) : s.cp === 0 ? 0 : null;
  if (w === null) return null; // a win made uncertain by the 50-move rule: the engine gives a small number
  return w === 0 ? { tone: 'plain', text: t('TABLEBASE_IT_IS_DRAW') } : { tone: 'good', text: t('TABLEBASE_SIDE_WINS', { side: tx(w > 0 ? sides.white : sides.black) }) };
}

/** Does the move hold much less than the engine claims? */
export const refuted = (claimed: Score, real: Score, white: boolean) =>
  winPctFor(claimed, white) - winPctFor(real, white) >= 8;

export type Glyph = '?!' | '?' | '??';
export const GLYPH_NAME: Record<Glyph, Key> = { '?!': 'INACCURACY', '?': 'MISTAKE', '??': 'BLUNDER' };
/** Winning-chance points lost by the move → verdict. Same thresholds as Lichess. */
export function judge(before: Score, after: Score, whiteMoved: boolean): { loss: number; glyph?: Glyph } {
  const loss = Math.max(0, winPctFor(before, whiteMoved) - winPctFor(after, whiteMoved));
  const glyph: Glyph | undefined = loss >= 15 ? '??' : loss >= 10 ? '?' : loss >= 5 ? '?!' : undefined;
  return glyph ? { loss, glyph } : { loss };
}

export interface Judged { ply: number; id: number; loss: number; glyph?: Glyph; best?: string }

/**
 * Judges the game from the end to the start. The value "before" a move is corrected with what is
 * found later: if the engine did not see a mate, the player is not to blame.
 * When the move played is the first choice, the alternative is the second choice, not itself.
 */
export function judgeGame(points: Map<number, ReviewPoint>, line: { id: number; uci: string }[], startPly: number) {
  const values = new Map<number, Score>();
  const moves: Judged[] = [];
  for (let i = line.length - 1; i >= 0; i--) {
    const p = points.get(i);
    if (!p) continue;
    const after = values.get(i + 1);
    if (!after) { values.set(i, p.score); continue; }
    const whiteMoved = (startPly + i) % 2 === 0;
    const wp = (s: Score) => winPctFor(s, whiteMoved);
    const next = line[i + 1];
    if (!next) continue;
    const played = next.uci;
    const alt = p.best === played ? p.second : p.best ? { move: p.best, score: p.score } : undefined;
    const better = alt && wp(alt.score) > wp(after) ? alt : undefined;
    values.set(i, better ? better.score : after);
    moves.unshift({ ply: i + 1, id: next.id, ...defined({ best: better?.move }), ...judge(better?.score ?? after, after, whiteMoved) });
  }
  return { values, moves };
}
