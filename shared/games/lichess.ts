import { normalizeMove, type Position } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen, parseFen } from 'chessops/fen';
import { ChildNode, makePgn, makeVariant, Node as PgnNode, parsePgn, type PgnNodeData } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { defaultPosition, setupPosition } from 'chessops/variant';
import { chess, stdUci } from './chess.ts';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';

/**
 * Le varianti degli scacchi di Lichess. Le regole sono quelle di chessops (le stesse di Lichess);
 * le posizioni si scrivono come le scrive Fairy-Stockfish (pezzi in mano tra [ ], scacchi da dare "3+3").
 */
export const LICHESS = ['crazyhouse', 'atomic', 'kingofthehill', '3check', 'horde', 'racingkings', 'antichess'] as const;
export type LichessId = (typeof LICHESS)[number];
export const isLichess = (id: string): id is LichessId => (LICHESS as readonly string[]).includes(id);

const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
/** Perché è finita, quando a deciderlo è la regola della variante. */
const WHY: Record<LichessId, (pos: Position, winner: Side | undefined) => string> = {
  crazyhouse: () => 'Fine della partita',
  atomic: () => 'Re saltato in aria',
  kingofthehill: () => 'Re al centro',
  '3check': () => 'Terzo scacco',
  horde: () => 'Orda distrutta',
  racingkings: (_, w) => (w ? 'Re in ottava traversa' : 'Tutti e due i re in ottava traversa'),
  antichess: () => 'Ha dato via tutti i pezzi',
};

function toRecord(n: PgnNode<PgnNodeData>): RecordNode[] {
  return n.children.map(c => ({ san: c.data.san, children: toRecord(c) }));
}

export function lichessRules(id: LichessId): Rules {
  const posOf = (fen: string): Position => setupPosition(id, parseFen(fen).unwrap()).unwrap();
  const start = makeFen(defaultPosition(id).toSetup());
  const end = (pos: Position): Ending | null => {
    const o = pos.outcome();
    if (!o) return null;
    const winner = o.winner ?? null;
    if (pos.isVariantEnd()) return { winner, why: WHY[id](pos, o.winner) };
    if (pos.isCheckmate()) return { winner, why: 'Scacco matto' };
    if (pos.isStalemate()) return { winner, why: winner ? 'Nessuna mossa possibile' : 'Stallo' };
    return { winner: null, why: 'Materiale insufficiente per vincere' };
  };
  return {
    id,
    start,
    // Come negli scacchi, più i pezzi in mano tra [ ] e i promossi segnati con ~.
    isFen: t => /^[\w/~[\]]+ [wb]( |$)/.test(t) && !t.includes('\n'),
    fen: t => makeFen(posOf(t).toSetup()),
    turn: fen => (fen.split(' ')[1] === 'b' ? 'black' : 'white'),
    ply(fen) { const p = posOf(fen); return (p.fullmoves - 1) * 2 + (p.turn === 'black' ? 1 : 0); },
    play(fen, uci) {
      const pos = posOf(fen), raw = parseUci(uci);
      if (!raw) return null;
      const m = normalizeMove(pos, raw);
      if (!pos.isLegal(m)) return null;
      const std = stdUci(pos, m), san = makeSanAndPlay(pos, m);
      // chessops scrive "@d5" per un pedone rimesso in gioco; Lichess e i PGN scrivono "P@d5".
      return { uci: std, san: san.startsWith('@') ? 'P' + san : san, fen: makeFen(pos.toSetup()) };
    },
    dests: fen => chessgroundDests(posOf(fen)) as Map<string, string[]>,
    promotions(fen, from, to) {
      const pos = posOf(fen), sq = parseUci(from + to);
      const piece = sq && 'from' in sq ? pos.board.get(sq.from) : undefined;
      if (piece?.role !== 'pawn' || !(to[1] === '8' || to[1] === '1')) return [];
      // Negli antiscacchi il re non è speciale: si può anche promuovere a re.
      return id === 'antichess' ? ['q', 'n', 'r', 'b', 'k'] : ['q', 'n', 'r', 'b'];
    },
    // Un pezzo rimesso in gioco (P@e4) evidenzia solo la casa d'arrivo.
    squares: uci => (/^[a-h][1-8][a-h][1-8]/.test(uci) ? [uci.slice(0, 2), uci.slice(2, 4)] : /^[PNBRQ]@[a-h][1-8]$/.test(uci) ? [uci.slice(2), uci.slice(2)] : null),
    isCheck: fen => posOf(fen).isCheck(),
    ending: fen => end(posOf(fen)),
    outcome(fens) {
      const last = fens.at(-1)!, pos = posOf(last);
      const e = end(pos);
      if (e) return e;
      // Stessa posizione = tutto uguale tranne i due contatori finali (anche pezzi in mano e scacchi da dare).
      const key = (f: string) => f.split(' ').slice(0, -2).join(' ');
      const k = key(last);
      if (fens.filter(f => key(f) === k).length >= 3) return { winner: null, why: 'Tripla ripetizione' };
      if (pos.halfmoves >= 100) return { winner: null, why: '50 mosse senza catture né mosse di pedone' };
      return null;
    },
    passTurn(fen) {
      const setup = parseFen(fen).unwrap();
      setup.turn = other(setup.turn);
      setup.epSquare = undefined;
      return makeFen(setup);
    },
    show: chess.show,
    fromSan(fen, san) {
      const pos = posOf(fen), m = parseSan(pos, san);
      return m ? stdUci(pos, m) : null;
    },
    // La variante è quella del gioco aperto, qualunque cosa dica l'intestazione.
    readGames: text => parsePgn(text).filter(g => g.moves.children.length || g.headers.has('FEN')).map((g): GameRecord => {
      let st: string | null = start;
      const f = g.headers.get('FEN');
      if (f) try { st = makeFen(posOf(f).toSetup()); } catch { st = null; }
      return { headers: g.headers, start: st, moves: toRecord(g.moves) };
    }),
    writeGame(g) {
      const moves = new PgnNode<PgnNodeData>();
      const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
        for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c.children, n); }
      };
      copy(g.moves, moves);
      const headers = new Map(g.headers);
      headers.set('Variant', makeVariant(id) ?? id);
      if (g.start && g.start !== start) { headers.set('SetUp', '1'); headers.set('FEN', g.start); }
      return makePgn({ headers, moves });
    },
  };
}

/** Pezzi in mano (crazyhouse), per colore: { white: { p: 2, n: 1 }, black: {} }. */
export function pocketsOf(fen: string): Record<Side, Partial<Record<'p' | 'n' | 'b' | 'r' | 'q', number>>> {
  const out: Record<Side, Partial<Record<'p' | 'n' | 'b' | 'r' | 'q', number>>> = { white: {}, black: {} };
  const m = /\[([^\]]*)\]/.exec(fen.split(' ')[0]);
  for (const c of m?.[1] ?? '') {
    const side: Side = c === c.toUpperCase() ? 'white' : 'black', r = c.toLowerCase() as 'p';
    if ('pnbrq'.includes(r)) out[side][r] = (out[side][r] ?? 0) + 1;
  }
  return out;
}
/** Scacchi che ciascuno deve ancora dare (tre scacchi); null se la posizione non li indica. */
export function checksLeft(fen: string): Record<Side, number> | null {
  const m = /^(\d)\+(\d)$/.exec(fen.split(' ')[4] ?? '');
  return m ? { white: Number(m[1]), black: Number(m[2]) } : null;
}
