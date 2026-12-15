import type { Bound, HistoryPoint, Line, OptionDef, Score, Snapshot, Wdl } from './types.ts';

export interface Info {
  depth?: number; seldepth?: number; multipv?: number; nodes?: number; nps?: number;
  hashfull?: number; tbhits?: number; time?: number;
  score?: Score; bound?: Bound; wdl?: Wdl; pv?: string[];
}

const INTS = new Set(['depth', 'seldepth', 'multipv', 'nodes', 'nps', 'hashfull', 'tbhits', 'time']);
/** Mossa: scacchi (e2e4, e7e8q), scacchiere più grandi fino a 16×16 (h10e10; a0a1 di Pikafish prima della traduzione), paracadutaggi dello shogi (P@e5), promozioni (b2h8+) e prese della dama coi pezzi presi in coda (c3e5d4). */
const MOVE = /^(?:[a-p]\d{1,2}|[A-Z]@)[a-p]\d{1,2}(?:[a-p]\d{1,2})*[a-z+]?$/;

/** Parser di una riga "info". L'ordine dei campi cambia da motore a motore: non lo si assume. */
export function parseInfo(line: string): Info | null {
  const w = line.trim().split(/\s+/);
  if (w[0] !== 'info') return null;
  const out: Info = {};
  for (let i = 1; i < w.length; i++) {
    const k = w[i];
    if (k === 'string') break;
    if (INTS.has(k)) {
      const n = Number(w[++i]);
      if (Number.isFinite(n)) (out as Record<string, number>)[k] = n;
    } else if (k === 'score') {
      const kind = w[++i], v = Number(w[++i]);
      if (!Number.isFinite(v)) continue;
      if (kind === 'cp') out.score = { cp: v };
      else if (kind === 'mate') out.score = { mate: v };
    } else if (k === 'lowerbound') out.bound = 'lower';
    else if (k === 'upperbound') out.bound = 'upper';
    else if (k === 'wdl') {
      const v = [Number(w[i + 1]), Number(w[i + 2]), Number(w[i + 3])];
      i += 3;
      if (v.every(Number.isFinite)) out.wdl = v as Wdl;
    } else if (k === 'pv') {
      out.pv = [];
      while (i + 1 < w.length && MOVE.test(w[i + 1])) out.pv.push(w[++i]);
    }
  }
  return out;
}

const neg = (s: Score): Score => ('cp' in s ? { cp: s.cp === 0 ? 0 : -s.cp } : { mate: -s.mate });
const startsWith = (long: string[], short: string[]) =>
  long.length > short.length && short.every((m, i) => long[i] === m);

/**
 * Trasforma il flusso grezzo in uno stato leggibile. Le regole vengono dai log reali:
 *  - una riga lower/upperbound ha spesso una PV di 1-2 mosse: non deve cancellare quella buona;
 *  - anche punteggi esatti possono arrivare con la PV tronca;
 *  - con un matto trovato arrivano centinaia di righe identiche in pochi millisecondi;
 *  - il bestmove finale può non coincidere con l'ultima PV riportata.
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
    if (!info.score || !info.pv?.length) return changed;

    const score = this.black ? neg(info.score) : info.score;
    const bound: Bound | undefined = info.bound && this.black ? (info.bound === 'lower' ? 'upper' : 'lower') : info.bound;
    const wdl = info.wdl && this.black ? ([info.wdl[2], info.wdl[1], info.wdl[0]] as Wdl) : info.wdl;
    const mp = info.multipv ?? 1, depth = info.depth ?? 0;
    const cur = this.lines.get(mp);

    if (bound && cur && !cur.provisional) {
      cur.probe = { move: info.pv[0], bound, score, depth };
      return true;
    }
    const keepPv = cur && info.pv.length <= 2 && startsWith(cur.pv, info.pv);
    this.lines.set(mp, {
      mp, depth, seldepth: info.seldepth ?? depth, score, wdl,
      pv: keepPv ? cur.pv : info.pv,
      pvDepth: keepPv ? cur.pvDepth : depth,
      provisional: bound,
    });
    if (mp === 1 && !bound) this.record({ t: info.time ?? this.stats.time, depth, score, move: info.pv[0] });
    return true;
  }

  private record(p: HistoryPoint) {
    const h = this.history, last = h.at(-1), prev = h.at(-2);
    // Comprime le raffiche: stessa mossa a pochi ms di distanza = un punto solo.
    if (last && prev && last.move === p.move && prev.move === p.move && p.t - prev.t < 25) h[h.length - 1] = p;
    else h.push(p);
  }

  finish(bestmove: string | undefined) {
    this.best = bestmove && MOVE.test(bestmove) ? bestmove : undefined;
    for (const l of this.lines.values()) delete l.probe;
  }

  snapshot(): Snapshot {
    const seen = new Map<string, Line>();
    // Durante un riordino MultiPV la stessa mossa può comparire due volte: vince la più profonda.
    for (const l of [...this.lines.values()].sort((a, b) => a.mp - b.mp)) {
      const dup = seen.get(l.pv[0]);
      if (!dup || l.depth > dup.depth) seen.set(l.pv[0], l);
    }
    return { lines: [...seen.values()].sort((a, b) => a.mp - b.mp), history: this.history, ...this.stats, bestmove: this.best };
  }
}

/** Opzioni che decide l'app, o che renderebbero illeggibile l'output. */
const RESERVED = /^(Threads|Hash|MultiPV|UCI_ShowWDL|UCI_Chess960|UCI_AnalyseMode|Ponder|WeightsFile|EvalFile.*|Minimal|PrettyPrint|Datagen|ShowCurrMove|VerboseMoveStats|LogLiveStats|LogFile|Debug Log File|ConfigFile|SmartPruningFactor)$/i;

/** "option name X type spin default 1 min 1 max 9": il nome può contenere spazi. */
export function parseOption(line: string): OptionDef | null {
  const m = /^option name (.+?) type (check|spin|combo|string)\b(.*)$/.exec(line.trim());
  if (!m || RESERVED.test(m[1])) return null;
  const type = m[2] as OptionDef['type'], rest = m[3];
  const num = (k: string) => { const r = new RegExp(` ${k} (-?\\d+)`).exec(rest); return r ? Number(r[1]) : undefined; };
  const raw = (type === 'string' ? / default ?(.*)$/ : / default (.*?)(?= min | max | var |$)/).exec(rest)?.[1].trim() ?? '';
  return {
    name: m[1], type, def: raw === '<empty>' ? '' : raw,
    ...(type === 'spin' ? { min: num('min'), max: num('max') } : {}),
    ...(type === 'combo' ? { vars: rest.split(' var ').slice(1).map(v => v.trim()) } : {}),
  };
}

/** Valore pronto da mandare al motore, o null se non è ammesso. Mai a capo: sarebbe un altro comando. */
export function cleanOption(d: OptionDef, value: string): string | null {
  if (d.type === 'check') return value === 'true' || value === 'false' ? value : null;
  if (d.type === 'combo') return d.vars!.includes(value) ? value : null;
  if (d.type === 'spin') {
    const n = Math.trunc(Number(value));
    return value.trim() && Number.isFinite(n) ? String(Math.min(d.max ?? n, Math.max(d.min ?? n, n))) : null;
  }
  return /[\r\n]/.test(value) ? null : value.trim();
}
