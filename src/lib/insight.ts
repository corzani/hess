import type { ReviewPoint, Score, Snapshot } from '../../shared/types.ts';
import { winPctFor } from '../../shared/score.ts';
import type { Rules } from '../../shared/games/index.ts';
import { nameOf, walkPv } from './tree.ts';
import { TB_CP, fmtScore } from '../../shared/score.ts';

export type Tone = 'plain' | 'good' | 'warn' | 'bad';
export interface Insight { tone: Tone; text: string }

const pts = (n: number) => `${Math.round(n)} ${Math.round(n) === 1 ? 'punto' : 'punti'}`;

/** Traduce i numeri del motore principale in frasi. Solo cose che i dati dicono davvero. */
export function insights(r: Rules, fen: string, snap: Snapshot | undefined, everyone: { name: string; snap: Snapshot; human?: boolean }[],
  check?: { score: Score; reply: string[] }): Insight[] {
  const out: Insight[] = [];
  const top = snap?.lines[0];
  if (!snap || !top) return out;
  const white = r.turn(fen) === 'white';
  const wp = (s: Score) => winPctFor(s, white);
  const san = (u: string) => nameOf(r, fen, u);
  const best = san(top.pv[0]);

  const failed = !!check && refuted(top.score, check.score, white);
  if (failed) {
    const reply = walkPv(r, fen, 0, [top.pv[0], ...check.reply], 2)[1];
    const what = 'mate' in check.score ? `matto in ${Math.abs(check.score.mate)}` : `in realtà ${fmtScore(check.score)}`;
    out.push({ tone: 'bad', text: `Controprova fallita: ${best} perde per ${reply ? r.show(reply.san) : '?'} (${what}). Non fidarti di questa riga.` });
  }
  const deepest = snap.history.reduce((a, p) => (p.depth > a.depth ? p : a), snap.history[0]);
  if (snap.bestmove && deepest && deepest.move !== top.pv[0] && deepest.depth >= top.depth + 4)
    out.push({ tone: 'warn', text: `Ha chiuso con una ricerca di profondità ${top.depth}, ma a ${deepest.depth} preferiva ${san(deepest.move)}.` });

  if ('mate' in top.score) {
    const n = Math.abs(top.score.mate), mine = top.score.mate > 0 === white;
    out.push(mine ? { tone: 'good', text: `${best} dà matto in ${n}.` } : { tone: 'bad', text: `Matto subìto in ${n}; ${best} resiste più a lungo.` });
  } else if (snap.lines.length > 1 && !failed) {
    const gap = wp(top.score) - wp(snap.lines[1].score);
    const close = snap.lines.filter(l => wp(top.score) - wp(l.score) <= 2);
    if (gap >= 10) out.push({ tone: 'warn', text: `Mossa unica: ${best}. Con ${san(snap.lines[1].pv[0])} perdi ${pts(gap)}.` });
    else if (close.length >= 3) out.push({ tone: 'plain', text: `${close.length} mosse quasi equivalenti: ${close.map(l => san(l.pv[0])).join(', ')}.` });
    else if (gap >= 4) out.push({ tone: 'plain', text: `${best} è preferibile, di ${pts(gap)} su ${san(snap.lines[1].pv[0])}.` });
  }

  if (top.probe && !snap.bestmove) {
    if (top.probe.move !== top.pv[0]) out.push({ tone: 'warn', text: `Sta per cambiare idea: ${san(top.probe.move)} sembra meglio di ${best}.` });
    else {
      const up = top.probe.bound === 'lower' === white;
      out.push({ tone: up ? 'good' : 'warn', text: `${best} sta ${up ? 'migliorando' : 'peggiorando'} a profondità ${top.probe.depth}.` });
    }
  }
  if (snap.bestmove && snap.bestmove !== top.pv[0])
    out.push({ tone: 'warn', text: `Ha scelto ${san(snap.bestmove)} all'ultimo, senza aggiornare la variante.` });

  const late = snap.history.filter(p => p.t >= Math.max(300, snap.time * 0.1));
  let flips = 0;
  for (let i = 1; i < late.length; i++) if (late[i].move !== late[i - 1].move) flips++;
  if (flips >= 3) out.push({ tone: 'warn', text: `Indeciso: ha cambiato mossa ${flips} volte. Lascialo pensare ancora.` });

  // Le reti Maia non dicono cosa è meglio, ma cosa farebbe una persona: non contano come dissenso.
  const others = everyone.filter(o => !o.human);
  for (const o of everyone) if (o.human && o.snap.lines[0]) {
    const m = o.snap.bestmove ?? o.snap.lines[0].pv[0];
    out.push(m === top.pv[0] ? { tone: 'plain', text: `${o.name} la troverebbe.` } : { tone: 'warn', text: `${o.name} giocherebbe ${san(m)}.` });
  }
  const dissent = others.filter(o => o.snap.lines[0] && o.snap.lines[0].pv[0] !== top.pv[0]);
  if (dissent.length) out.push({ tone: 'plain', text: dissent.map(o => `${o.name} preferisce ${san(o.snap.lines[0].pv[0])}`).join('; ') + '.' });
  else if (others.filter(o => o.snap.lines[0]).length) out.push({ tone: 'good', text: `Tutti i motori concordano su ${best}.` });
  return out;
}

/** Il risultato esatto negli scacchi, quando la posizione sta nelle tablebase installate (men pezzi) e il motore le ha usate. */
export function tbVerdict(fen: string, snap: Snapshot | undefined, men: number, sides: { white: string; black: string }): Insight | null {
  const top = snap?.lines[0];
  if (!men || !top || !snap.tbhits) return null;
  const [board, , castling] = fen.split(' ');
  if (castling !== '-' || (board.match(/[a-z]/gi)?.length ?? 0) > men) return null;
  const s = top.score;
  const w = 'mate' in s ? Math.sign(s.mate) : Math.abs(s.cp) >= TB_CP ? Math.sign(s.cp) : s.cp === 0 ? 0 : null;
  if (w === null) return null; // vittoria che la regola delle 50 mosse rende incerta: il motore dà un numero piccolo
  return w === 0 ? { tone: 'plain', text: 'Tablebase: è patta.' } : { tone: 'good', text: `Tablebase: vince il ${w > 0 ? sides.white : sides.black}.` };
}

/** La mossa regge molto meno di quanto il motore dichiara? */
export const refuted = (claimed: Score, real: Score, white: boolean) =>
  winPctFor(claimed, white) - winPctFor(real, white) >= 8;

export type Glyph = '?!' | '?' | '??';
export const GLYPH_NAME: Record<Glyph, string> = { '?!': 'imprecisione', '?': 'errore', '??': 'svista' };
/** Punti di probabilità persi dalla mossa → giudizio. Stesse soglie di Lichess. */
export function judge(before: Score, after: Score, whiteMoved: boolean): { loss: number; glyph?: Glyph } {
  const loss = Math.max(0, winPctFor(before, whiteMoved) - winPctFor(after, whiteMoved));
  return { loss, glyph: loss >= 15 ? '??' : loss >= 10 ? '?' : loss >= 5 ? '?!' : undefined };
}

export interface Judged { ply: number; id: number; loss: number; glyph?: Glyph; best?: string }

/**
 * Giudica la partita dalla fine all'inizio. Il valore "prima" di una mossa viene corretto con quello
 * che si scopre dopo: se il motore non vedeva un matto, la colpa non è di chi ha giocato.
 * Quando la mossa giocata è la prima scelta, l'alternativa è la seconda scelta, non sé stessa.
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
    const played = line[i + 1].uci;
    const alt = p.best === played ? p.second : p.best ? { move: p.best, score: p.score } : undefined;
    const better = alt && wp(alt.score) > wp(after) ? alt : undefined;
    values.set(i, better ? better.score : after);
    moves.unshift({ ply: i + 1, id: line[i + 1].id, best: better?.move, ...judge(better?.score ?? after, after, whiteMoved) });
  }
  return { values, moves };
}
