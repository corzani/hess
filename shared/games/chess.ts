import { castlingSide, Chess, normalizeMove, type Position } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen';
import { ChildNode, makePgn, Node as PgnNode, parsePgn, startingPosition, type PgnNodeData } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import type { Move } from 'chessops/types';
import { kingCastlesTo, makeSquare, makeUci, parseUci } from 'chessops/util';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';

/** Posizione di chessops; eccezione se la FEN non è valida. */
export function posOf(fen: string): Position { return Chess.fromSetup(parseFen(fen).unwrap()).unwrap(); }

/**
 * Posizione del Fischer Random (Chess960): qualcuno può ancora arroccare, ma re o torre non stanno sulle case
 * di sempre (e1/e8, angoli). Lì l'arrocco si scrive "re prende torre", perché "re va in g1" può essere ambiguo.
 */
export function is960(pos: Position): boolean {
  for (const rook of pos.castles.castlingRights) {
    const back = rook < 8 ? 0 : 56;
    if (rook !== back && rook !== back + 7) return true;
    if (pos.board.kingOf(back === 0 ? 'white' : 'black') !== back + 4) return true;
  }
  return false;
}

/** UCI dell'app: arrocco come e1g1 negli scacchi normali, "re prende torre" (e1h1, b1a1…) nelle posizioni 960. */
export function stdUci(pos: Position, m: Move): string {
  const side = castlingSide(pos, m);
  return side && 'from' in m && !is960(pos) ? makeSquare(m.from) + makeSquare(kingCastlesTo(pos.turn, side)) : makeUci(m);
}

/** Posizione iniziale del Fischer Random numero n (0–959, numerazione di Scharnagl; la 518 è quella normale). */
export function chess960Start(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 959) throw new Error('il numero del Fischer Random va da 0 a 959');
  const row: (string | null)[] = Array(8).fill(null);
  const free = () => row.flatMap((c, i) => (c ? [] : [i]));
  let k = n;
  row[(k % 4) * 2 + 1] = 'b'; k = Math.floor(k / 4);
  row[(k % 4) * 2] = 'b'; k = Math.floor(k / 4);
  row[free()[k % 6]] = 'q'; k = Math.floor(k / 6);
  const KNIGHTS = [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]][k];
  const f = free(); row[f[KNIGHTS[0]]] = 'n'; row[f[KNIGHTS[1]]] = 'n';
  const [a, b, c] = free(); row[a] = 'r'; row[b] = 'k'; row[c] = 'r';
  const black = row.join('');
  return `${black}/pppppppp/8/8/8/8/PPPPPPPP/${black.toUpperCase()} w KQkq - 0 1`;
}
/** Un numero a caso del Fischer Random, esclusa la 518 (sarebbero gli scacchi normali). */
export function random960(rnd = Math.random): number { const n = Math.floor(rnd() * 959); return n >= 518 ? n + 1 : n; }
/** Il numero del Fischer Random di una posizione iniziale; null se non lo è. */
export function chess960Number(fen: string): number | null {
  const w = fen.split(' ');
  if (!/^[rnbqk]{8}\/p{8}\/8\/8\/8\/8\/P{8}\/[RNBQK]{8}$/.test(w[0]) || w[1] !== 'w') return null;
  for (let n = 0; n < 960; n++) if (chess960Start(n).split(' ')[0] === w[0]) return n;
  return null;
}

/** Mosse dell'app → come le vuole un motore con UCI_Chess960 acceso: arrocco sempre "re prende torre". */
export function movesFor960(fen: string, moves: string[]): string[] {
  const pos = posOf(fen), out: string[] = [];
  for (const u of moves) {
    const raw = parseUci(u), m = raw && normalizeMove(pos, raw);
    if (!m || !pos.isLegal(m)) return [...out, ...moves.slice(out.length)];
    out.push(makeUci(m)); pos.play(m);
  }
  return out;
}
/** Mosse di un motore con UCI_Chess960 acceso → come le scrive l'app, a partire da `fen`. Si ferma alla prima illegale. */
export function movesFrom960(fen: string, moves: string[]): string[] {
  const pos = posOf(fen), out: string[] = [];
  for (const u of moves) {
    const raw = parseUci(u), m = raw && normalizeMove(pos, raw);
    if (!m || !pos.isLegal(m)) return [...out, ...moves.slice(out.length)];
    out.push(stdUci(pos, m)); pos.play(m);
  }
  return out;
}
/** La posizione dopo le mosse. */
export function fenAfter(fen: string, moves: string[]): string {
  const pos = posOf(fen);
  for (const u of moves) { const raw = parseUci(u), m = raw && normalizeMove(pos, raw); if (!m || !pos.isLegal(m)) break; pos.play(m); }
  return makeFen(pos.toSetup());
}
/** Accetta entrambe le scritture dell'arrocco; null se la mossa non è legale. */
export function legalUci(pos: Position, uci: string): string | null {
  const raw = parseUci(uci);
  if (!raw) return null;
  const m = normalizeMove(pos, raw);
  return pos.isLegal(m) ? stdUci(pos, m) : null;
}

const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
const FIG: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };

function positionEnd(pos: Position): Ending | null {
  if (pos.isCheckmate()) return { winner: other(pos.turn), why: 'Scacco matto' };
  if (pos.isStalemate()) return { winner: null, why: 'Stallo' };
  if (pos.isInsufficientMaterial()) return { winner: null, why: 'Materiale insufficiente per dare matto' };
  return null;
}

function toRecord(n: PgnNode<PgnNodeData>): RecordNode[] {
  return n.children.map(c => ({ san: c.data.san, children: toRecord(c) }));
}

export const chess: Rules = {
  id: 'chess',
  start: INITIAL_FEN,
  isFen: t => /^[\w/]+ [wb]( |$)/.test(t) && !t.includes('\n'),
  fen: t => makeFen(posOf(t).toSetup()),
  turn: fen => (fen.split(' ')[1] === 'b' ? 'black' : 'white'),
  ply(fen) { const p = posOf(fen); return (p.fullmoves - 1) * 2 + (p.turn === 'black' ? 1 : 0); },
  play(fen, uci) {
    const pos = posOf(fen), raw = parseUci(uci);
    if (!raw) return null;
    const m = normalizeMove(pos, raw);
    if (!pos.isLegal(m)) return null;
    const std = stdUci(pos, m), san = makeSanAndPlay(pos, m);
    return { uci: std, san, fen: makeFen(pos.toSetup()) };
  },
  // Nel 960 il re va portato sulla torre: le case "g1/c1" sarebbero ambigue.
  dests: fen => { const pos = posOf(fen); return chessgroundDests(pos, { chess960: is960(pos) }) as Map<string, string[]>; },
  promotions(fen, from, to) {
    const pos = posOf(fen), sq = parseUci(from + to);
    const piece = sq && 'from' in sq ? pos.board.get(sq.from) : undefined;
    return piece?.role === 'pawn' && (to[1] === '8' || to[1] === '1') ? ['q', 'n', 'r', 'b'] : [];
  },
  squares: uci => (/^[a-h][1-8][a-h][1-8]/.test(uci) ? [uci.slice(0, 2), uci.slice(2, 4)] : null),
  isCheck: fen => posOf(fen).isCheck(),
  ending: fen => positionEnd(posOf(fen)),
  outcome(fens) {
    const last = fens.at(-1)!, pos = posOf(last);
    const end = positionEnd(pos);
    if (end) return end;
    // Stessa posizione = stessi pezzi, stesso tratto, stessi arrocchi e stessa presa al varco.
    // Ripetizione e 50 mosse in torneo vanno richieste: qui si applicano da sole, come fanno i siti di gioco.
    const key = (f: string) => f.split(' ').slice(0, 4).join(' ');
    const k = key(last);
    if (fens.filter(f => key(f) === k).length >= 3) return { winner: null, why: 'Tripla ripetizione' };
    if (pos.halfmoves >= 100) return { winner: null, why: '50 mosse senza catture né mosse di pedone' };
    return null;
  },
  passTurn: fen => fen.replace(/ ([wb]) /, (_, c) => (c === 'w' ? ' b ' : ' w ')).replace(/ [a-h][36] /, ' - '),
  /** Figurine al posto delle lettere: si leggono in qualunque lingua. */
  show: san => san.replace(/[KQRBN]/g, c => FIG[c]),
  fromSan(fen, san) {
    const pos = posOf(fen), m = parseSan(pos, san);
    return m ? stdUci(pos, m) : null;
  },
  readGames: text => parsePgn(text).filter(g => g.moves.children.length || g.headers.has('FEN')).map(g => {
    let start: string | null = null;
    try { start = makeFen(startingPosition(g.headers).unwrap().toSetup()); } catch { /* FEN non valida */ }
    return { headers: g.headers, start, moves: toRecord(g.moves) };
  }),
  writeGame(g) {
    const moves = new PgnNode<PgnNodeData>();
    const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
      for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c.children, n); }
    };
    copy(g.moves, moves);
    const headers = new Map(g.headers);
    if (g.start && g.start !== INITIAL_FEN) { headers.set('SetUp', '1'); headers.set('FEN', g.start); }
    if (g.start && is960(posOf(g.start))) headers.set('Variant', 'Chess960');
    return makePgn({ headers, moves });
  },
};

