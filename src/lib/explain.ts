/**
 * «Why is this move wrong?» in words, from the lines the engine already gave: what the reply wins
 * (a piece left hanging, a fork, a mate, a pawn that promotes) and what the better move would have won.
 * Chess only (standard and Fischer Random): chessops plays the lines. No engine call: the text is as good as the lines.
 */
import { Chess, normalizeMove } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { attacks } from 'chessops/attacks';
import { makeSquare, parseUci } from 'chessops/util';
import type { Color, Role, Square } from 'chessops/types';
import { t } from '../../shared/i18n.ts';
import type { Key } from '../../shared/i18n/en.ts';

const VALUE: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
const PIECE: Record<Role, Key> = { pawn: 'THE_PAWN', knight: 'THE_KNIGHT', bishop: 'THE_BISHOP', rook: 'THE_ROOK', queen: 'THE_QUEEN', king: 'THE_KING' };
/** How far the lines are read: far enough for an exchange, not so far that it becomes another story. */
const PLIES = 6;
const MATE_PLIES = 12;

type Step = { pos: Chess; uci: string; san: string; from: Square; to: Square; captured?: Role; by: Color; promotion?: Role };

function position(fen: string): Chess | null {
  const s = parseFen(fen);
  if (!s.isOk) return null;
  const p = Chess.fromSetup(s.value);
  return p.isOk ? p.value : null;
}
/** The line played out, as far as it is legal; each step with the position after it. */
function play(fen: string, ucis: string[]): { start: Chess; steps: Step[] } | null {
  const start = position(fen);
  if (!start) return null;
  const pos = start.clone(), steps: Step[] = [];
  for (const u of ucis) {
    const raw = parseUci(u);
    if (!raw || !('from' in raw)) break;
    const m = normalizeMove(pos, raw);
    if (!('from' in m) || !pos.isLegal(m)) break;
    const piece = pos.board.get(m.from), by = pos.turn, san = makeSan(pos, m);
    const victim = pos.board.get(m.to);
    const captured = victim && victim.color !== by ? victim.role : piece?.role === 'pawn' && m.to === pos.epSquare ? 'pawn' : undefined;
    pos.play(m);
    steps.push({ pos: pos.clone(), uci: u, san, from: m.from, to: m.to, by, ...(captured ? { captured } : {}), ...(m.promotion ? { promotion: m.promotion } : {}) });
  }
  return { start, steps };
}
const material = (pos: Chess, side: Color) => {
  let n = 0;
  for (const [, p] of pos.board) n += (p.color === side ? 1 : -1) * VALUE[p.role];
  return n;
};
const piece = (r: Role) => t(PIECE[r]);
const worth = (s: Step) => (s.captured ? VALUE[s.captured] : 0);
const weight = (r: Role) => (r === 'king' ? 99 : VALUE[r]);
const sq = (s: Square) => makeSquare(s);

/** The pieces of `side` (worth at least a knight, or the king) attacked by the piece on `from`. */
function attacked(pos: Chess, from: Square, side: Color): { role: Role; at: Square }[] {
  const p = pos.board.get(from);
  if (!p) return [];
  const out: { role: Role; at: Square }[] = [];
  for (const at of attacks(p, from, pos.board.occupied)) {
    const v = pos.board.get(at);
    if (v && v.color === side && (v.role === 'king' || VALUE[v.role] > VALUE[p.role] || VALUE[v.role] >= 3)) out.push({ role: v.role, at });
  }
  return out;
}

/**
 * Up to two sentences: what goes wrong after the move, then what the better move would have given.
 * reply: the engine's line after the move (the opponent first); better: the engine's line from the same position.
 * show: how a move is written (figurines…).
 */
export function explain(fen: string, move: string, reply: readonly string[], better: readonly string[] = [], show: (san: string) => string = s => s): string[] {
  const out: string[] = [];
  const line = play(fen, [move, ...reply.slice(0, MATE_PLIES)]);
  const first = line?.steps[0];
  if (!line || !first) return out;
  const me = line.start.turn, them: Color = me === 'white' ? 'black' : 'white';
  const text = (steps: Step[]) => steps.map(s => show(s.san)).join(' ');
  const after = line.steps.slice(1);

  // 1. A mate against us, at the end of the line.
  const last = line.steps.at(-1);
  if (last && last.by === them && last.pos.isCheckmate()) out.push(t('WHY_ALLOWS_MATE', { n: Math.ceil(after.length / 2), line: text(after) }));
  else {
    // 2. Material: from before our move to the end of the exchange (the window ends on our move when it can, so a recapture counts).
    let end = Math.min(after.length, PLIES);
    if (end < after.length && after[end - 1]?.by === them && after[end]?.captured) end++;
    const window = after.slice(0, end), endPos = window.at(-1)?.pos;
    const lost = endPos ? material(line.start, me) - material(endPos, me) : 0;
    const ours = window.filter(s => s.by === them && s.captured).sort((a, b) => worth(b) - worth(a));
    const victim = ours[0];
    /** The line up to the capture that matters: what follows is another story. */
    const upTo = (st: Step | undefined) => text(st ? window.slice(0, window.indexOf(st) + 1) : window);
    const lastCapture = window.filter(st => st.captured).at(-1);
    const promo = window.find(s => s.by === them && s.promotion);
    if (lost >= 2 && victim?.captured) {
      const role = victim.captured;
      // A fork: one of their moves attacks two of our pieces at once, and one of them falls.
      const fork = window.find((s, i) => s.by === them && i < window.indexOf(victim) && attacked(s.pos, s.to, me).length >= 2);
      const movedTo = first.to, before = line.start;
      const [a, b] = fork ? attacked(fork.pos, fork.to, me).sort((x, y) => weight(y.role) - weight(x.role)) : [];
      if (fork && a && b) {
        const attacker = fork.pos.board.get(fork.to)?.role ?? 'pawn';
        out.push(t('WHY_FORK', { move: show(fork.san), attacker: piece(attacker), a: `${piece(a.role)} (${sq(a.at)})`, b: `${piece(b.role)} (${sq(b.at)})`, line: upTo(victim) }));
      } else if (victim.to === movedTo && ours.indexOf(victim) === 0) {
        out.push(t('WHY_MOVED_PIECE_LOST', { piece: piece(role), sq: sq(movedTo), line: upTo(victim) }));
      } else {
        // The piece that moved was guarding the one that falls.
        const moved = before.board.get(first.from);
        const guarded = moved && attacks(moved, first.from, before.board.occupied).has(victim.to) && !attacks(moved, first.to, first.pos.board.occupied).has(victim.to);
        if (moved && guarded && victim.to !== first.to) out.push(t('WHY_LEFT_UNDEFENDED', { moved: piece(moved.role), piece: piece(role), sq: sq(victim.to), line: upTo(victim) }));
        else if (role === 'pawn') out.push(t('WHY_LOSES_PAWNS', { n: lost, line: upTo(lastCapture) }));
        else out.push(t('WHY_LOSES_PIECE', { piece: piece(role), sq: sq(victim.to), line: upTo(victim) }));
      }
    } else if (promo) out.push(t('WHY_LETS_PROMOTE', { line: text(window.slice(0, window.indexOf(promo) + 1)) }));
    else if (lost >= 2) out.push(t('WHY_LOSES_PAWNS', { n: lost, line: upTo(lastCapture) }));
  }

  // 3. What the better move would have given.
  const g = better.length && better[0] !== move ? gain(fen, better) : null;
  if (g?.mate) out.push(t('WHY_MISSED_MATE', { move: show(g.first), n: g.mate }));
  else if (g?.piece) out.push(t('WHY_MISSED_WIN', { move: show(g.first), piece: g.piece === 'pawn' ? t('N_PAWNS', { n: g.won }) : piece(g.piece) }));
  return out;
}

/**
 * What a line wins for the side to move: a mate (in moves), or material (pawns, and the best piece taken) when at least 2 pawns' worth.
 * first: the line's first move, as SAN. Null if the line is not legal from its first move.
 */
export function gain(fen: string, line: readonly string[]): { first: string; mate?: number; won: number; piece?: Role } | null {
  const good = play(fen, line.slice(0, MATE_PLIES));
  const g = good?.steps ?? [], g0 = g[0], gEnd = g.at(-1);
  if (!good || !g0 || !gEnd) return null;
  const me = good.start.turn;
  if (gEnd.by === me && gEnd.pos.isCheckmate()) return { first: g0.san, mate: Math.ceil(g.length / 2), won: 0 };
  let k = Math.min(g.length, PLIES + 1);
  if (k < g.length && g[k - 1]?.by === me && g[k]?.captured) k++;
  const upto = g.slice(0, k), endPos = upto.at(-1)?.pos;
  const won = endPos ? material(endPos, me) - material(good.start, me) : 0;
  const best = upto.filter(s => s.by === me && s.captured).sort((a, b) => worth(b) - worth(a))[0];
  return won >= 2 && best?.captured ? { first: g0.san, won, piece: best.captured } : { first: g0.san, won };
}
