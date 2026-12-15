import type { Xray } from '../../shared/types.ts';
import { chess } from '../../shared/games/chess.ts';
import { nameOf } from './tree.ts';
import { attacks } from 'chessops/attacks';
import type { Position } from 'chessops/chess';
import { SquareSet } from 'chessops/squareSet';
import type { Color, Role } from 'chessops/types';
import { makeSquare, opposite, parseSquare, squareFile, squareRank } from 'chessops/util';

const NAME: Record<Role, [one: string, the: string]> = {
  pawn: ['un pedone', 'pedone'], knight: ['un cavallo', 'cavallo'], bishop: ['un alfiere', 'alfiere'],
  rook: ['una torre', 'torre'], queen: ['una donna', 'donna'], king: ['un re', 're'],
};
const FIG: Record<Role, string> = { pawn: '', knight: '♘', bishop: '♗', rook: '♖', queen: '♕', king: '♔' };

export interface Worth {
  sq: string; v: number; role: Role; color: Color;
  /** le altre case, dalla migliore */
  others: [string, number][];
  /** quanto vale qui lo stesso pezzo su una casa media; manca se le case possibili sono troppo poche */
  typical?: number;
  tone: 'up' | 'mid' | 'down';
}

/** ▲▼ confrontano il pezzo con sé stesso su una casa media. Non col valore da manuale: la rete ha una scala sua, e la donna risulterebbe scarsa sempre. */
export function worths(pos: Position, x: Xray): Worth[] {
  return Object.entries(x.values).flatMap(([sq, v]): Worth[] => {
    const p = pos.board.get(parseSquare(sq)!);
    if (!p) return [];
    const others = Object.entries(x.there[sq] ?? {}).sort((a, b) => b[1] - a[1]), n = others.length;
    const typical = n >= 5 ? (others[(n - 1) >> 1][1] + others[n >> 1][1]) / 2 : undefined;
    const d = typical === undefined ? 0 : v - typical, enough = Math.abs(d) >= Math.max(.3, .12 * Math.abs(typical ?? 0));
    return [{ sq, v, role: p.role, color: p.color, others, typical, tone: v < -.3 ? 'down' : !enough ? 'mid' : d > 0 ? 'up' : 'down' }];
  });
}

export interface Reason { title: string; verdict: string; /** la prima è il punto di partenza, le altre si sommano fino a total */ parts: { label: string; v: number }[]; total: number; facts: string[] }

export const round = (n: number) => Math.round(n * 10) / 10 || 0;
const list = (a: string[]) => a.length > 1 ? `${a.slice(0, -1).join(', ')} e ${a.at(-1)}` : a[0];

/** Perché un pezzo vale quel numero: ogni voce è la differenza fra due valori misurati, quindi la somma torna per costruzione. */
export function explain(pos: Position, w: Worth, x: Pick<Xray, 'opening' | 'best' | 'without' | 'compared'>): Reason {
  const opening = x.opening[w.role] as number | undefined;
  const { typical, others } = w, [one, name] = NAME[w.role], n = others.length;
  const steps: [string, number][] = [];
  if (opening !== undefined) steps.push([`${one[0].toUpperCase()}${one.slice(1)} a inizio partita`, opening]);
  if (typical !== undefined) steps.push([opening === undefined ? 'Qui, su una casa media' : 'Cambia la posizione', typical], [`Sta in ${w.sq} e non su una casa media`, w.v]);
  else steps.push([opening === undefined ? 'Qui' : 'Cambia la posizione', w.v]);
  // Si arrotondano i livelli, non le differenze: così le voci scritte sommano davvero al totale scritto.
  const parts = steps.map(([label, v], i) => ({ label, v: round(round(v) - (i ? round(steps[i - 1][1]) : 0)) })).filter((p, i) => i === 0 || p.v !== 0);
  const verdict = w.v < -.3 ? `Dà fastidio: senza, ${w.color === 'white' ? 'il Bianco' : 'il Nero'} starebbe meglio.`
    : !x.compared ? 'Quanto conta la casa non si può dire con questa versione di Stockfish.'
    : typical === undefined ? 'Troppo poche case libere per dire se sta bene qui.'
    : w.tone === 'up' ? 'Sta meglio qui che su una casa media.' : w.tone === 'down' ? 'Sta peggio qui che su una casa media.' : 'Qui rende come su una casa media.';
  const facts = boardFacts(pos, w), gone = x.without[w.sq];
  // Il motivo più concreto: cosa succederebbe se sparisse. Solo prese e scacchi: una mossa tranquilla diversa non spiega niente.
  if (gone) {
    const san = nameOf(chess, gone.fen, gone.move), who = pos.turn === 'white' ? 'Bianco' : 'Nero';
    if (!/[x+#]/.test(san)) { /* niente di concreto da mostrare */ }
    else if (gone.move !== x.best) facts.unshift(`Se non ci fosse, il ${who} giocherebbe ${san}`);
    else if (w.color !== pos.turn && opening !== undefined && w.v > opening + 1.5) facts.unshift(`Se non ci fosse, ${san} del ${who} sarebbe molto più forte`);
  }
  if (typical !== undefined && w.role !== 'pawn') {
    const better = others.filter(([, v]) => v > w.v + .05).length, best = others.slice(0, 3).filter(([, v]) => v >= w.v + .3);
    facts.push(better === 0 ? `Per la rete ${w.sq} è la sua casa migliore` : `Per la rete ${w.sq} è la ${better + 1}ª casa su ${n + 1}` + (best.length ? `; meglio ${list(best.map(([q, v]) => `${q} (${v.toFixed(1)})`))}` : ''));
  }
  return { title: `${name[0].toUpperCase()}${name.slice(1)} ${w.sq}`, verdict, parts, total: round(w.v), facts };
}

/** I pezzi senza i quali c'è matto: non hanno un valore in pedoni. */
export const vital = (x: Xray) => Object.entries(x.without).flatMap(([sq, w]) => w.mate === undefined ? [] : [{ sq, mate: w.mate }]);

/** Cose che si vedono sulla scacchiera: vere, ma senza un peso in pedoni, perché la rete non dice quanto contano una per una. */
function boardFacts(pos: Position, w: Worth): string[] {
  const sq = parseSquare(w.sq)!, { board } = pos, out: string[] = [], file = squareFile(sq), rank = squareRank(sq);
  const own = board[w.color], foe = board[opposite(w.color)], white = w.color === 'white';
  const label = (s: number) => FIG[board.get(s)!.role] + makeSquare(s);
  const hitting = (side: SquareSet) => [...side].filter(s => s !== sq && attacks(board.get(s)!, s, board.occupied).has(sq)).map(label);
  if (w.role !== 'pawn') {
    let guarded = SquareSet.empty();
    for (const s of foe.intersect(board.pawn)) guarded = guarded.union(attacks(board.get(s)!, s, board.occupied));
    const reach = attacks({ role: w.role, color: w.color }, sq, board.occupied).diff(own), safe = reach.diff(guarded).size();
    const open = attacks({ role: w.role, color: w.color }, sq, SquareSet.empty()).size();
    out.push(`Raggiunge ${reach.size()} ${reach.size() === 1 ? 'casa' : 'case'} su ${open} a scacchiera vuota` + (safe < reach.size() ? `, ${safe} non difese da pedoni` : ''));
  }
  const att = hitting(foe), def = hitting(own);
  if (att.length) out.push(`Attaccato da ${list(att)}` + (def.length ? `, difeso da ${list(def)}` : ', non difeso'));
  const pawnsOn = (side: SquareSet, f: number) => [...side.intersect(board.pawn)].filter(s => squareFile(s) === f);
  if (w.role === 'rook') {
    const mine = pawnsOn(own, file).length, theirs = pawnsOn(foe, file).length;
    out.push(!mine && !theirs ? 'Colonna aperta' : !mine ? 'Colonna semiaperta' : 'Colonna chiusa da un proprio pedone');
  }
  if (w.role === 'bishop') {
    const same = [...own.intersect(board.pawn)].filter(s => (squareFile(s) + squareRank(s)) % 2 === (file + rank) % 2).length;
    if (same) out.push(`${same} ${same === 1 ? 'proprio pedone' : 'propri pedoni'} sulle case del suo colore`);
    if (own.intersect(board.bishop).size() === 2) out.push('Fa parte della coppia degli alfieri');
  }
  if (w.role === 'pawn') {
    const ahead = (s: number) => white ? squareRank(s) > rank : squareRank(s) < rank;
    const near = [file - 1, file + 1];
    if (![file, ...near].some(f => pawnsOn(foe, f).some(ahead)) && !pawnsOn(own, file).some(ahead)) {
      const left = white ? 7 - rank : rank;
      out.push(`Passato, ${left === 1 ? 'a una casa' : `a ${left} case`} dalla promozione`);
    }
    if (!near.some(f => pawnsOn(own, f).length)) out.push('Isolato: nessun pedone amico sulle colonne accanto');
    if (pawnsOn(own, file).length > 1) out.push('Doppiato');
  }
  return out;
}
