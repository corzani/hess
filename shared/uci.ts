import type { Bound, HistoryPoint, Line, OptionDef, Score, Snapshot, Wdl } from './types.ts';
import { defined, isNonEmpty } from './fp.ts';

export interface Info {
  depth?: number; seldepth?: number; multipv?: number; nodes?: number; nps?: number;
  hashfull?: number; tbhits?: number; time?: number;
  score?: Score; bound?: Bound; wdl?: Wdl; pv?: string[];
}

const INTS = new Set(['depth', 'seldepth', 'multipv', 'nodes', 'nps', 'hashfull', 'tbhits', 'time']);
/** Move: chess (e2e4, e7e8q), bigger boards up to 16×16 (h10e10; Pikafish's a0a1 before translation), shogi drops (P@e5), promotions (b2h8+) and draughts captures with the captured pieces appended (c3e5d4). */
/** A move as engines write it: from-to (squares up to p16), a drop (P@e5; +L@e1 drops it promoted, as in Kyoto shogi), captures through squares (draughts),
 *  promotion; then, in duck chess, the Amazons and the like, the wall placed after it ("e2e4,e4d6"). */
const MOVE = /^(?:[a-p]\d{1,2}|\+?[A-Z]@)[a-p]\d{1,2}(?:[a-p]\d{1,2})*[a-z+]?(?:,[a-p]\d{1,2}[a-p]\d{1,2})?$/;

/** Parser for an "info" line. The order of fields changes from engine to engine: it is not assumed. */
export function parseInfo(line: string): Info | null {
  const w = line.trim().split(/\s+/), word = (i: number) => w[i] ?? '';
  if (word(0) !== 'info') return null;
  const out: Info = {};
  for (let i = 1; i < w.length; i++) {
    const k = word(i);
    if (k === 'string') break;
    if (INTS.has(k)) {
      const n = Number(word(++i));
      if (Number.isFinite(n)) (out as Record<string, number>)[k] = n;
    } else if (k === 'score') {
      const kind = word(++i), v = Number(word(++i));
      if (!Number.isFinite(v)) continue;
      if (kind === 'cp') out.score = { cp: v };
      else if (kind === 'mate') out.score = { mate: v };
    } else if (k === 'lowerbound') out.bound = 'lower';
    else if (k === 'upperbound') out.bound = 'upper';
    else if (k === 'wdl') {
      const v: Wdl = [Number(word(i + 1)), Number(word(i + 2)), Number(word(i + 3))];
      i += 3;
      if (v.every(Number.isFinite)) out.wdl = v;
    } else if (k === 'pv') {
      out.pv = [];
      while (MOVE.test(word(i + 1))) out.pv.push(word(++i));
    }
  }
  return out;
}

const neg = (s: Score): Score => ('cp' in s ? { cp: s.cp === 0 ? 0 : -s.cp } : { mate: -s.mate });
const startsWith = (long: string[], short: string[]) =>
  long.length > short.length && short.every((m, i) => long[i] === m);

/**
 * Turns the raw stream into a readable state. The rules come from real logs:
 *  - a lower/upperbound line often has a PV of 1-2 moves: it must not wipe out the good one;
 *  - exact scores too can arrive with a truncated PV;
 *  - once a mate is found hundreds of identical lines arrive within a few milliseconds;
 *  - the final bestmove may differ from the last PV reported.
 */
export class Tracker {
  private black: boolean;
  private lines = new Map<number, Line>();
  private history: HistoryPoint[] = [];
  private stats = { nodes: 0, nps: 0, hashfull: 0, tbhits: 0, time: 0 };
  private best: string | undefined;

  constructor(blackToMove: boolean) { this.black = blackToMove; }

  feed(info: Info): boolean {
    let changed = false;
    for (const k of ['nodes', 'nps', 'hashfull', 'tbhits', 'time'] as const) {
      if (info[k] !== undefined) { this.stats[k] = info[k]; changed = true; }
    }
    const pv = info.pv;
    if (!info.score || !isNonEmpty(pv)) return changed;

    const score = this.black ? neg(info.score) : info.score;
    const bound: Bound | undefined = info.bound && this.black ? (info.bound === 'lower' ? 'upper' : 'lower') : info.bound;
    const wdl = info.wdl && this.black ? ([info.wdl[2], info.wdl[1], info.wdl[0]] as Wdl) : info.wdl;
    const mp = info.multipv ?? 1, depth = info.depth ?? 0;
    const cur = this.lines.get(mp);

    if (bound && cur && !cur.provisional) {
      cur.probe = { move: pv[0], bound, score, depth };
      return true;
    }
    const keep = cur && pv.length <= 2 && startsWith(cur.pv, pv) ? cur : null;
    this.lines.set(mp, {
      mp, depth, seldepth: info.seldepth ?? depth, score, ...defined({ wdl, provisional: bound }),
      pv: keep ? keep.pv : pv,
      pvDepth: keep ? keep.pvDepth : depth,
    });
    if (mp === 1 && !bound) this.record({ t: info.time ?? this.stats.time, depth, score, move: pv[0] });
    return true;
  }

  private record(p: HistoryPoint) {
    const h = this.history, last = h.at(-1), prev = h.at(-2);
    // Squashes bursts: same move a few ms apart = a single point.
    if (last && prev && last.move === p.move && prev.move === p.move && p.t - prev.t < 25) h[h.length - 1] = p;
    else h.push(p);
  }

  finish(bestmove: string | undefined) {
    this.best = bestmove && MOVE.test(bestmove) ? bestmove : undefined;
    for (const l of this.lines.values()) delete l.probe;
  }

  snapshot(): Snapshot {
    const seen = new Map<string, Line>();
    // During a MultiPV reordering the same move may appear twice: the deepest wins.
    for (const l of [...this.lines.values()].sort((a, b) => a.mp - b.mp)) {
      const dup = seen.get(l.pv[0]);
      if (!dup || l.depth > dup.depth) seen.set(l.pv[0], l);
    }
    return { lines: [...seen.values()].sort((a, b) => a.mp - b.mp), history: this.history, ...this.stats, ...defined({ bestmove: this.best }) };
  }
}

/** Options the app decides, or that would make the output unreadable. */
const RESERVED = /^(Threads|Hash|MultiPV|UCI_ShowWDL|UCI_Chess960|UCI_AnalyseMode|Ponder|WeightsFile|EvalFile.*|Minimal|PrettyPrint|Datagen|ShowCurrMove|VerboseMoveStats|LogLiveStats|LogFile|Debug Log File|ConfigFile|SmartPruningFactor)$/i;

/** "option name X type spin default 1 min 1 max 9": the name may contain spaces. */
export function parseOption(line: string): OptionDef | null {
  const [, name, type, rest = ''] = /^option name (.+?) type (check|spin|combo|string)\b(.*)$/.exec(line.trim()) ?? [];
  if (!name || !type || RESERVED.test(name)) return null;
  const num = (k: string) => { const r = new RegExp(` ${k} (-?\\d+)`).exec(rest)?.[1]; return r === undefined ? undefined : Number(r); };
  const raw = (type === 'string' ? / default ?(.*)$/ : / default (.*?)(?= min | max | var |$)/).exec(rest)?.[1]?.trim() ?? '';
  const def = raw === '<empty>' ? '' : raw;
  if (type === 'spin') return { name, def, type, ...defined({ min: num('min'), max: num('max') }) };
  if (type === 'combo') return { name, def, type, vars: rest.split(' var ').slice(1).map(v => v.trim()) };
  return { name, def, type: type === 'check' ? 'check' : 'string' };
}

/** Value ready to send to the engine, or null if not allowed. Never a newline: that would be another command. */
export function cleanOption(d: OptionDef, value: string): string | null {
  if (d.type === 'check') return value === 'true' || value === 'false' ? value : null;
  if (d.type === 'combo') return d.vars.includes(value) ? value : null;
  if (d.type === 'spin') {
    const n = Math.trunc(Number(value));
    return value.trim() && Number.isFinite(n) ? String(Math.min(d.max ?? n, Math.max(d.min ?? n, n))) : null;
  }
  return /[\r\n]/.test(value) ? null : value.trim();
}
