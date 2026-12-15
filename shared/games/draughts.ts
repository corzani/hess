import { makePgn, Node as PgnNode, ChildNode, type PgnNodeData } from 'chessops/pgn';
import { parseRawPgn } from './pgn.ts';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';

/**
 * Dama internazionale (10×10, regole FMJD), scritta qui: nessuna libreria la conosce.
 *
 * Case: per le persone e nei file sono numerate da 1 a 50 (1–5 in alto, dalla parte del Nero; 46–50 in basso).
 * Dentro l'app si scrivono come case della scacchiera, da a1 a j10 (46 = a1, 5 = j10), così scacchiera e frecce
 * funzionano come negli altri giochi. Una mossa è partenza + arrivo; una presa aggiunge le case dei pezzi presi,
 * in ordine di numero ("c3e5d4" = 46x37 prendendo 41… vedi toUci). Così la si traduce nel protocollo Hub
 * ("28x19x23") senza conoscere la posizione.
 *
 * Posizione: la FEN della dama (PDN), "W:W31,32,…,K50:B1,…,20:H0:F1" — chi muove, pezzi bianchi e neri
 * (K = dama), H = semimosse di sole dame senza prese (regola delle 25 mosse), F = numero della mossa.
 */

type Piece = 'w' | 'W' | 'b' | 'B' | '';
interface Pos { sq: Piece[]; turn: 'W' | 'B'; half: number; full: number }
interface Mv { from: number; to: number; caps: number[]; paths: number[][] }

export const DRAUGHTS_START = 'W:W31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50:B1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20:H0:F1';

// --- geometria -------------------------------------------------------------------------------------------
const rowOf = (n: number) => Math.floor((n - 1) / 5);
const colOf = (n: number) => 2 * ((n - 1) % 5) + (rowOf(n) % 2 === 0 ? 1 : 0);
/** casa scura in riga r (0 = in alto) e colonna c, o 0 */
const at = (r: number, c: number) => (r < 0 || r > 9 || c < 0 || c > 9 || (r + c) % 2 === 0 ? 0 : r * 5 + Math.floor(c / 2) + 1);
const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const;
/** RAY[n][d]: le case in fila partendo da n nella direzione d */
const RAY: number[][][] = [[]];
for (let n = 1; n <= 50; n++) RAY.push(DIRS.map(([dr, dc]) => {
  const out: number[] = [];
  for (let r = rowOf(n) + dr, c = colOf(n) + dc, s = at(r, c); s; r += dr, c += dc, s = at(r, c)) out.push(s);
  return out;
}));

/** 46 → "a1", 5 → "j10" */
export const toAlg = (n: number) => 'abcdefghij'[colOf(n)] + (10 - rowOf(n));
/** "a1" → 46; 0 se non è una casa scura */
export function fromAlg(s: string): number {
  const m = /^([a-j])(10|[1-9])$/.exec(s);
  return m ? at(10 - Number(m[2]), m[1].charCodeAt(0) - 97) : 0;
}
const SQUARES = /[a-j](?:10|[1-9])/g;
/** Le case di una mossa interna, come numeri: [partenza, arrivo, …presi]. */
export const uciSquares = (uci: string) => (uci.match(SQUARES) ?? []).map(fromAlg);

// --- posizione ---------------------------------------------------------------------------------------------
const colorOf = (p: Piece) => (p === 'w' || p === 'W' ? 'W' : p === 'b' || p === 'B' ? 'B' : '');
const isKing = (p: Piece) => p === 'W' || p === 'B';

function parse(text: string): Pos {
  const t = text.trim().replace(/^"+|[".]+$/g, '');
  const sq: Piece[] = Array(51).fill('');
  // Posizione del protocollo Hub: chi muove + 50 caratteri (w b W B e).
  const hub = /^([WB])([wbWBe]{50})$/.exec(t);
  if (hub) {
    [...hub[2]].forEach((c, i) => (sq[i + 1] = c === 'e' ? '' : (c as Piece)));
    return check({ sq, turn: hub[1] as 'W' | 'B', half: 0, full: 1 });
  }
  const f = t.split(':').map(x => x.trim());
  if (!/^[WB]$/i.test(f[0] ?? '')) throw new Error('posizione di dama non valida');
  const pos: Pos = { sq, turn: f[0].toUpperCase() as 'W' | 'B', half: 0, full: 1 };
  for (const field of f.slice(1)) {
    const k = field[0]?.toUpperCase(), rest = field.slice(1);
    if (k === 'H' && /^\d+$/.test(rest)) { pos.half = Number(rest); continue; }
    if (k === 'F' && /^\d+$/.test(rest)) { pos.full = Math.max(1, Number(rest)); continue; }
    if (k !== 'W' && k !== 'B') throw new Error('posizione di dama non valida');
    for (const item of rest.split(',').map(x => x.trim()).filter(Boolean)) {
      const m = /^(K?)(\d+)(?:-(\d+))?$/i.exec(item);
      if (!m) throw new Error('posizione di dama non valida');
      const a = Number(m[2]), b = m[3] ? Number(m[3]) : a;
      for (let n = a; n <= b; n++) {
        if (n < 1 || n > 50 || sq[n]) throw new Error('posizione di dama non valida');
        sq[n] = (m[1] ? k : k.toLowerCase()) as Piece;
      }
    }
  }
  return check(pos);
}
/** Una pedina sull'ultima traversa sarebbe già diventata dama. */
function check(p: Pos): Pos {
  for (let n = 1; n <= 5; n++) if (p.sq[n] === 'w') throw new Error('posizione di dama non valida: pedina bianca sull\'ultima traversa');
  for (let n = 46; n <= 50; n++) if (p.sq[n] === 'b') throw new Error('posizione di dama non valida: pedina nera sull\'ultima traversa');
  return p;
}
const list = (p: Pos, c: 'W' | 'B') => p.sq.flatMap((x, n) => (colorOf(x) === c ? [(isKing(x) ? 'K' : '') + n] : [])).join(',');
const board = (p: Pos) => `${p.turn}:W${list(p, 'W')}:B${list(p, 'B')}`;
const write = (p: Pos) => `${board(p)}:H${p.half}:F${p.full}`;
/** La posizione nel protocollo Hub. */
export const toHubPos = (fen: string) => { const p = parse(fen); return p.turn + p.sq.slice(1).map(x => x || 'e').join(''); };

// --- mosse ---------------------------------------------------------------------------------------------------
function captures(p: Pos, from: number, out: Mv[]) {
  const me = colorOf(p.sq[from]), king = isKing(p.sq[from]), b = p.sq.slice();
  b[from] = ''; // durante la presa la casa di partenza è libera
  const enemy = (n: number) => b[n] !== '' && colorOf(b[n]) !== me;
  const step = (sq: number, caps: number[], path: number[]) => {
    let more = false;
    for (let d = 0; d < 4; d++) {
      const ray = RAY[sq][d];
      let i = 0;
      if (king) while (i < ray.length && b[ray[i]] === '') i++;
      const x = ray[i];
      // I pezzi presi restano sulla scacchiera fino alla fine della presa: non si saltano due volte e fanno da muro.
      if (x === undefined || !enemy(x) || caps.includes(x)) continue;
      for (let j = i + 1; j < ray.length && b[ray[j]] === ''; j++) {
        more = true;
        step(ray[j], [...caps, x], [...path, ray[j]]);
        if (!king) break;
      }
    }
    if (!more && caps.length) out.push({ from, to: sq, caps: [...caps].sort((a, z) => a - z), paths: [path] });
  };
  step(from, [], [from]);
}
function moves(p: Pos): Mv[] {
  const caps: Mv[] = [];
  for (let n = 1; n <= 50; n++) if (colorOf(p.sq[n]) === p.turn) captures(p, n, caps);
  if (caps.length) {
    // Presa obbligatoria, e del maggior numero di pezzi. Stessi pezzi per strade diverse = stessa mossa.
    const most = Math.max(...caps.map(m => m.caps.length)), seen = new Map<string, Mv>();
    for (const m of caps.filter(m => m.caps.length === most)) {
      const k = toUci(m), old = seen.get(k);
      if (old) old.paths.push(...m.paths); else seen.set(k, m);
    }
    return [...seen.values()];
  }
  const out: Mv[] = [];
  for (let n = 1; n <= 50; n++) {
    const x = p.sq[n];
    if (colorOf(x) !== p.turn) continue;
    // Le pedine vanno avanti (il Bianco verso l'alto); le dame scorrono quanto vogliono.
    const dirs = isKing(x) ? [0, 1, 2, 3] : x === 'w' ? [0, 1] : [2, 3];
    for (const d of dirs) for (const s of RAY[n][d]) {
      if (p.sq[s] !== '') break;
      out.push({ from: n, to: s, caps: [], paths: [[n, s]] });
      if (!isKing(x)) break;
    }
  }
  return out;
}
const toUci = (m: Mv) => [m.from, m.to, ...m.caps].map(toAlg).join('');
function apply(p: Pos, m: Mv): Pos {
  const sq = p.sq.slice(), x = sq[m.from];
  sq[m.from] = '';
  for (const c of m.caps) sq[c] = '';
  // Diventa dama solo la pedina che finisce la mossa sull'ultima traversa.
  sq[m.to] = x === 'w' && m.to <= 5 ? 'W' : x === 'b' && m.to >= 46 ? 'B' : x;
  return { sq, turn: p.turn === 'W' ? 'B' : 'W', half: isKing(x) && !m.caps.length ? p.half + 1 : 0, full: p.turn === 'B' ? p.full + 1 : p.full };
}
/** 32-28, 28x19; se due prese vanno dalla stessa casa alla stessa casa, tutte le case toccate: 28x37x46. */
function sanOf(m: Mv, all: Mv[]) {
  if (!m.caps.length) return `${m.from}-${m.to}`;
  const twin = all.some(o => o !== m && o.from === m.from && o.to === m.to);
  return twin ? m.paths[0].join('x') : `${m.from}x${m.to}`;
}

// --- fine partita -------------------------------------------------------------------------------------------
const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
const sideOf = (c: 'W' | 'B'): Side => (c === 'W' ? 'white' : 'black');
function positionEnd(p: Pos): Ending | null {
  if (moves(p).length) return null;
  const none = !p.sq.some(x => colorOf(x) === p.turn);
  return { winner: other(sideOf(p.turn)), why: none ? 'Nessun pezzo rimasto: perde chi deve muovere' : 'Nessuna mossa possibile: perde chi deve muovere' };
}
/**
 * Finali con una dama sola da una parte (regolamento FMJD): contro tre pezzi con almeno una dama si ha patta
 * dopo 16 mosse a testa; contro due pezzi o meno, con almeno una dama, dopo 5. 0 = nessuno dei due casi.
 */
function lateClass(p: Pos) {
  const count = (c: 'W' | 'B') => {
    const mine = p.sq.filter(x => colorOf(x) === c);
    return { n: mine.length, kings: mine.filter(isKing).length };
  };
  const w = count('W'), b = count('B');
  for (const [lone, rest] of [[w, b], [b, w]]) {
    if (lone.n !== 1 || lone.kings !== 1 || rest.kings < 1) continue;
    if (rest.n === 3) return 32;
    if (rest.n <= 2) return 10;
  }
  return 0;
}

export const draughts: Rules = {
  id: 'draughts',
  start: DRAUGHTS_START,
  isFen: t => !t.trim().includes('\n') && (/^\s*"?[WB]:[WB]/i.test(t) || /^\s*[WB][wbWBe]{50}\s*$/.test(t)),
  fen: t => write(parse(t)),
  turn: fen => sideOf(parse(fen).turn),
  ply(fen) { const p = parse(fen); return (p.full - 1) * 2 + (p.turn === 'B' ? 1 : 0); },
  play(fen, uci) {
    const p = parse(fen), all = moves(p), [from, to, ...caps] = uciSquares(uci);
    if (!from || !to) return null;
    // Dalla scacchiera arrivano solo partenza e arrivo: bastano se la presa è una sola.
    const fit = all.filter(m => m.from === from && m.to === to && (caps.length ? m.caps.join() === [...caps].sort((a, z) => a - z).join() : true));
    if (fit.length !== 1) return null;
    const m = fit[0];
    return { uci: toUci(m), san: sanOf(m, all), fen: write(apply(p, m)) };
  },
  dests(fen) {
    const out = new Map<string, string[]>();
    for (const m of moves(parse(fen))) {
      const f = toAlg(m.from), t = toAlg(m.to), l = out.get(f) ?? [];
      if (!l.includes(t)) l.push(t);
      out.set(f, l);
    }
    return out;
  },
  /** Più prese con la stessa partenza e lo stesso arrivo: le case dei pezzi presi, da aggiungere alla mossa. */
  promotions(fen, from, to) {
    const fit = moves(parse(fen)).filter(m => toAlg(m.from) === from && toAlg(m.to) === to);
    return fit.length > 1 ? fit.map(m => m.caps.map(toAlg).join('')) : [];
  },
  squares(uci) { const s = uci.match(SQUARES); return s && s.length >= 2 ? [s[0], s[1]] : null; },
  isCheck: () => false,
  ending: fen => positionEnd(parse(fen)),
  outcome(fens) {
    const last = parse(fens.at(-1)!);
    const end = positionEnd(last);
    if (end) return end;
    const key = board(last);
    if (fens.filter(f => board(parse(f)) === key).length >= 3) return { winner: null, why: 'Tripla ripetizione' };
    if (last.half >= 50) return { winner: null, why: '25 mosse a testa di sole dame, senza prese né pedine mosse' };
    const late = lateClass(last);
    if (late) {
      let plies = 0;
      for (let i = fens.length - 2; i >= 0 && lateClass(parse(fens[i])) === late; i--) plies++;
      if (plies >= late) return { winner: null, why: late === 32 ? 'Una dama contro tre pezzi: 16 mosse a testa senza vincere' : 'Una dama contro due pezzi o meno: 5 mosse a testa senza vincere' };
    }
    return null;
  },
  passTurn(fen) { const p = parse(fen); return write({ ...p, turn: p.turn === 'W' ? 'B' : 'W' }); },
  show: san => san,
  fromSan(fen, san) {
    const s = san.trim().replace(/\s+/g, '').replace(/[!?+#]+$/, '');
    if (/^[a-j]/.test(s)) return draughts.play(fen, s)?.uci ?? null;
    const n = s.split(/[-x:]/).map(Number);
    if (n.length < 2 || n.some(x => !Number.isInteger(x) || x < 1 || x > 50)) return null;
    const p = parse(fen), all = moves(p), take = s.includes('x') || s.includes(':');
    const ends = all.filter(m => m.from === n[0] && !!m.caps.length === take);
    let fit = n.length === 2 ? ends.filter(m => m.to === n[1]) : [];
    if (n.length > 2) {
      // Tutte le case toccate (28x37x46), oppure come le scrive Hub: partenza, arrivo e pezzi presi (28x19x23).
      fit = ends.filter(m => m.to === n.at(-1) && m.paths.some(path => path.join() === n.join()));
      if (!fit.length) fit = ends.filter(m => m.to === n[1] && m.caps.join() === n.slice(2).sort((a, z) => a - z).join());
    }
    return fit.length === 1 ? toUci(fit[0]) : null;
  },
  readGames: text => parseRawPgn(text).filter(g => g.moves.length || g.headers.has('FEN')).map(g => {
    let start: string | null = null;
    try { start = write(parse(g.headers.get('FEN') ?? DRAUGHTS_START)); } catch { /* FEN non valida */ }
    return { headers: g.headers, start, moves: g.moves } satisfies GameRecord;
  }),
  writeGame(g) {
    const root = new PgnNode<PgnNodeData>();
    const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
      for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c.children, n); }
    };
    copy(g.moves, root);
    const headers = new Map(g.headers);
    headers.set('GameType', '20');
    headers.delete('Variant');
    if (g.start && g.start !== DRAUGHTS_START) headers.set('FEN', g.start); else headers.delete('FEN');
    headers.delete('SetUp');
    return makePgn({ headers, moves: root });
  },
  boardFen(fen) {
    const p = parse(fen), rows: string[] = [];
    for (let r = 0; r < 10; r++) {
      let row = '', empty = 0;
      for (let c = 0; c < 10; c++) {
        const x = p.sq[at(r, c)] ?? '';
        if (!at(r, c) || !x) { empty++; continue; }
        if (empty) { row += empty; empty = 0; }
        row += { w: 'M', W: 'K', b: 'm', B: 'k' }[x];
      }
      rows.push(row + (empty ? empty : ''));
    }
    return rows.join('/');
  },
};

/** Numero di mosse legali a profondità d: serve per controllare il generatore di mosse coi valori noti. */
export function perft(fen: string, d: number): number {
  const go = (p: Pos, d: number): number => {
    const ms = moves(p);
    return d === 1 ? ms.length : ms.reduce((s, m) => s + go(apply(p, m), d - 1), 0);
  };
  return go(parse(fen), d);
}
/** La casa per le persone: "a1" → 46. */
export const squareNumber = fromAlg;
