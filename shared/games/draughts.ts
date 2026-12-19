import { makePgn, Node as PgnNode, ChildNode, type PgnNodeData } from 'chessops/pgn';
import { readRawGames } from './pgn.ts';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';
import { t } from '../i18n.ts';
import { at as nth } from '../fp.ts';

/**
 * International draughts (10×10, FMJD rules), written here: no library knows it.
 *
 * Squares: for people and in files they are numbered 1 to 50 (1–5 at the top, on Black's side; 46–50 at the bottom).
 * Inside the app they are written as board squares, a1 to j10 (46 = a1, 5 = j10), so board and arrows
 * work as in the other games. A move is from + to; a capture adds the squares of the captured pieces,
 * in number order ("c3e5d4" = 46x37 capturing 41… see toUci). So it translates into the Hub protocol
 * ("28x19x23") without knowing the position.
 *
 * Position: the draughts FEN (PDN), "W:W31,32,…,K50:B1,…,20:H0:F1" — side to move, white and black pieces
 * (K = king), H = plies with kings only and no captures (25-move rule), F = move number.
 */

type Piece = 'w' | 'W' | 'b' | 'B' | '';
interface Pos { sq: Piece[]; turn: 'W' | 'B'; half: number; full: number }
interface Mv { from: number; to: number; caps: number[]; paths: number[][] }

export const DRAUGHTS_START = 'W:W31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50:B1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20:H0:F1';

// --- geometry --------------------------------------------------------------------------------------------
const rowOf = (n: number) => Math.floor((n - 1) / 5);
const colOf = (n: number) => 2 * ((n - 1) % 5) + (rowOf(n) % 2 === 0 ? 1 : 0);
/** dark square in row r (0 = top) and column c, or 0 */
const at = (r: number, c: number) => (r < 0 || r > 9 || c < 0 || c > 9 || (r + c) % 2 === 0 ? 0 : r * 5 + Math.floor(c / 2) + 1);
const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const;
/** RAY[n][d]: the squares in a line starting from n in direction d */
const RAY: (readonly number[])[][] = [[]];
for (let n = 1; n <= 50; n++) RAY.push(DIRS.map(([dr, dc]) => {
  const out: number[] = [];
  for (let r = rowOf(n) + dr, c = colOf(n) + dc, s = at(r, c); s; r += dr, c += dc, s = at(r, c)) out.push(s);
  return out;
}));
const ray = (n: number, d: number): readonly number[] => RAY[n]?.[d] ?? [];
/** What stands on square n: '' for an empty square, and for anything outside the board. */
const on = (sq: readonly Piece[], n: number): Piece => sq[n] ?? '';

/** 46 → "a1", 5 → "j10" */
export const toAlg = (n: number) => nth([...'abcdefghij'], colOf(n)) + (10 - rowOf(n));
/** "a1" → 46; 0 if it is not a dark square */
export function fromAlg(s: string): number {
  const [, file, rank] = /^([a-j])(10|[1-9])$/.exec(s) ?? [];
  return file && rank ? at(10 - Number(rank), file.charCodeAt(0) - 97) : 0;
}
const SQUARES = /[a-j](?:10|[1-9])/g;
/** The squares of an internal move, as numbers: [from, to, …captured]. */
export const uciSquares = (uci: string) => (uci.match(SQUARES) ?? []).map(fromAlg);

// --- position ------------------------------------------------------------------------------------------------
const colorOf = (p: Piece) => (p === 'w' || p === 'W' ? 'W' : p === 'b' || p === 'B' ? 'B' : '');
const isKing = (p: Piece) => p === 'W' || p === 'B';

function parse(text: string): Pos {
  const raw = text.trim().replace(/^"+|[".]+$/g, '');
  const sq: Piece[] = Array(51).fill('');
  // Hub protocol position: side to move + 50 characters (w b W B e).
  const [, hubTurn, hubBoard] = /^([WB])([wbWBe]{50})$/.exec(raw) ?? [];
  if (hubTurn && hubBoard) {
    [...hubBoard].forEach((c, i) => (sq[i + 1] = c === 'e' ? '' : (c as Piece)));
    return check({ sq, turn: hubTurn as 'W' | 'B', half: 0, full: 1 });
  }
  const [first = '', ...fields] = raw.split(':').map(x => x.trim());
  if (!/^[WB]$/i.test(first)) throw new Error(t('INVALID_DRAUGHTS_POSITION'));
  const pos: Pos = { sq, turn: first.toUpperCase() as 'W' | 'B', half: 0, full: 1 };
  for (const field of fields) {
    const k = field[0]?.toUpperCase(), rest = field.slice(1);
    if (k === 'H' && /^\d+$/.test(rest)) { pos.half = Number(rest); continue; }
    if (k === 'F' && /^\d+$/.test(rest)) { pos.full = Math.max(1, Number(rest)); continue; }
    if (k !== 'W' && k !== 'B') throw new Error(t('INVALID_DRAUGHTS_POSITION'));
    for (const item of rest.split(',').map(x => x.trim()).filter(Boolean)) {
      const [, king, from, to] = /^(K?)(\d+)(?:-(\d+))?$/i.exec(item) ?? [];
      if (!from) throw new Error(t('INVALID_DRAUGHTS_POSITION'));
      const a = Number(from), b = to ? Number(to) : a;
      for (let n = a; n <= b; n++) {
        if (n < 1 || n > 50 || on(sq, n)) throw new Error(t('INVALID_DRAUGHTS_POSITION'));
        sq[n] = (king ? k : k.toLowerCase()) as Piece;
      }
    }
  }
  return check(pos);
}
/** A man on the last rank would already have become a king. */
function check(p: Pos): Pos {
  for (let n = 1; n <= 5; n++) if (p.sq[n] === 'w') throw new Error(t('INVALID_DRAUGHTS_POSITION_WHITE_MAN'));
  for (let n = 46; n <= 50; n++) if (p.sq[n] === 'b') throw new Error(t('INVALID_DRAUGHTS_POSITION_BLACK_MAN'));
  return p;
}
const list = (p: Pos, c: 'W' | 'B') => p.sq.flatMap((x, n) => (colorOf(x) === c ? [(isKing(x) ? 'K' : '') + n] : [])).join(',');
const board = (p: Pos) => `${p.turn}:W${list(p, 'W')}:B${list(p, 'B')}`;
const write = (p: Pos) => `${board(p)}:H${p.half}:F${p.full}`;
/** The position in the Hub protocol. */
export const toHubPos = (fen: string) => { const p = parse(fen); return p.turn + p.sq.slice(1).map(x => x || 'e').join(''); };

// --- moves ---------------------------------------------------------------------------------------------------
function captures(p: Pos, from: number, out: Mv[]) {
  const me = colorOf(on(p.sq, from)), king = isKing(on(p.sq, from)), b = p.sq.slice();
  b[from] = ''; // during a capture the starting square is free
  const enemy = (n: number) => on(b, n) !== '' && colorOf(on(b, n)) !== me;
  const step = (sq: number, caps: number[], path: number[]) => {
    let more = false;
    for (let d = 0; d < 4; d++) {
      const line = ray(sq, d), free = (j: number) => j < line.length && on(b, nth(line, j)) === '';
      let i = 0;
      if (king) while (free(i)) i++;
      const x = line[i];
      // Captured pieces stay on the board until the capture ends: they cannot be jumped twice and they block.
      if (x === undefined || !enemy(x) || caps.includes(x)) continue;
      for (let j = i + 1; free(j); j++) {
        more = true;
        step(nth(line, j), [...caps, x], [...path, nth(line, j)]);
        if (!king) break;
      }
    }
    if (!more && caps.length) out.push({ from, to: sq, caps: [...caps].sort((a, z) => a - z), paths: [path] });
  };
  step(from, [], [from]);
}
function moves(p: Pos): Mv[] {
  const caps: Mv[] = [];
  for (let n = 1; n <= 50; n++) if (colorOf(on(p.sq, n)) === p.turn) captures(p, n, caps);
  if (caps.length) {
    // Capturing is compulsory, and of the largest number of pieces. Same pieces by different paths = same move.
    const most = Math.max(...caps.map(m => m.caps.length)), seen = new Map<string, Mv>();
    for (const m of caps.filter(m => m.caps.length === most)) {
      const k = toUci(m), old = seen.get(k);
      if (old) old.paths.push(...m.paths); else seen.set(k, m);
    }
    return [...seen.values()];
  }
  const out: Mv[] = [];
  for (let n = 1; n <= 50; n++) {
    const x = on(p.sq, n);
    if (colorOf(x) !== p.turn) continue;
    // Men move forward (White upwards); kings slide as far as they like.
    const dirs = isKing(x) ? [0, 1, 2, 3] : x === 'w' ? [0, 1] : [2, 3];
    for (const d of dirs) for (const s of ray(n, d)) {
      if (on(p.sq, s) !== '') break;
      out.push({ from: n, to: s, caps: [], paths: [[n, s]] });
      if (!isKing(x)) break;
    }
  }
  return out;
}
const toUci = (m: Mv) => [m.from, m.to, ...m.caps].map(toAlg).join('');
function apply(p: Pos, m: Mv): Pos {
  const sq = p.sq.slice(), x = on(sq, m.from);
  sq[m.from] = '';
  for (const c of m.caps) sq[c] = '';
  // Only a man that ends its move on the last rank becomes a king.
  sq[m.to] = x === 'w' && m.to <= 5 ? 'W' : x === 'b' && m.to >= 46 ? 'B' : x;
  return { sq, turn: p.turn === 'W' ? 'B' : 'W', half: isKing(x) && !m.caps.length ? p.half + 1 : 0, full: p.turn === 'B' ? p.full + 1 : p.full };
}
/** 32-28, 28x19; if two captures go from the same square to the same square, every square touched: 28x37x46. */
function sanOf(m: Mv, all: Mv[]) {
  if (!m.caps.length) return `${m.from}-${m.to}`;
  const twin = all.some(o => o !== m && o.from === m.from && o.to === m.to);
  return twin ? nth(m.paths, 0).join('x') : `${m.from}x${m.to}`;
}

// --- end of game -------------------------------------------------------------------------------------------
const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
const sideOf = (c: 'W' | 'B'): Side => (c === 'W' ? 'white' : 'black');
function positionEnd(p: Pos): Ending | null {
  if (moves(p).length) return null;
  const none = !p.sq.some(x => colorOf(x) === p.turn);
  return { winner: other(sideOf(p.turn)), why: none ? 'NO_PIECES_LEFT_SIDE_TO' : 'NO_LEGAL_MOVE_SIDE_TO_MOVE' };
}
/**
 * Endings with a single king on one side (FMJD rules): against three pieces including a king it is a draw
 * after 16 moves each; against two pieces or fewer, including a king, after 5. 0 = neither case.
 */
function lateClass(p: Pos) {
  const count = (c: 'W' | 'B') => {
    const mine = p.sq.filter(x => colorOf(x) === c);
    return { n: mine.length, kings: mine.filter(isKing).length };
  };
  const w = count('W'), b = count('B');
  for (const [lone, rest] of [[w, b], [b, w]] as const) {
    if (lone.n !== 1 || lone.kings !== 1 || rest.kings < 1) continue;
    if (rest.n === 3) return 32;
    if (rest.n <= 2) return 10;
  }
  return 0;
}

export const draughts: Rules = {
  id: 'draughts',
  start: DRAUGHTS_START,
  isFen: text => !text.trim().includes('\n') && (/^\s*"?[WB]:[WB]/i.test(text) || /^\s*[WB][wbWBe]{50}\s*$/.test(text)),
  fen: text => write(parse(text)),
  turn: fen => sideOf(parse(fen).turn),
  ply(fen) { const p = parse(fen); return (p.full - 1) * 2 + (p.turn === 'B' ? 1 : 0); },
  play(fen, uci) {
    const p = parse(fen), all = moves(p), [from, to, ...caps] = uciSquares(uci);
    if (!from || !to) return null;
    // From the board only from and to arrive: enough when there is a single capture.
    const fit = all.filter(m => m.from === from && m.to === to && (caps.length ? m.caps.join() === [...caps].sort((a, z) => a - z).join() : true));
    if (fit.length !== 1) return null;
    const m = nth(fit, 0);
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
  /** Several captures with the same from and to: the squares of the captured pieces, to add to the move. */
  promotions(fen, from, to) {
    const fit = moves(parse(fen)).filter(m => toAlg(m.from) === from && toAlg(m.to) === to);
    return fit.length > 1 ? fit.map(m => m.caps.map(toAlg).join('')) : [];
  },
  squares(uci) { const [from, to] = uci.match(SQUARES) ?? []; return from && to ? [from, to] : null; },
  isCheck: () => false,
  ending: fen => positionEnd(parse(fen)),
  outcome(fens) {
    const last = parse(nth(fens, fens.length - 1));
    const end = positionEnd(last);
    if (end) return end;
    const key = board(last);
    if (fens.filter(f => board(parse(f)) === key).length >= 3) return { winner: null, why: 'THREEFOLD_REPETITION' };
    if (last.half >= 50) return { winner: null, why: 'N25_MOVES_EACH_WITH_KINGS' };
    const late = lateClass(last);
    if (late) {
      let plies = 0;
      for (let i = fens.length - 2; i >= 0 && lateClass(parse(nth(fens, i))) === late; i--) plies++;
      if (plies >= late) return { winner: null, why: late === 32 ? 'ONE_KING_AGAINST_THREE_PIECES' : 'ONE_KING_AGAINST_TWO_PIECES' };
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
      // Every square touched (28x37x46), or as Hub writes them: from, to and captured pieces (28x19x23).
      fit = ends.filter(m => m.to === n.at(-1) && m.paths.some(path => path.join() === n.join()));
      if (!fit.length) fit = ends.filter(m => m.to === n[1] && m.caps.join() === n.slice(2).sort((a, z) => a - z).join());
    }
    return fit.length === 1 ? toUci(nth(fit, 0)) : null;
  },
  readGames: text => readRawGames(text, DRAUGHTS_START, fen => write(parse(fen))),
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

/** Number of legal moves at depth d: used to check the move generator against known values. */
export function perft(fen: string, d: number): number {
  const go = (p: Pos, d: number): number => {
    const ms = moves(p);
    return d === 1 ? ms.length : ms.reduce((s, m) => s + go(apply(p, m), d - 1), 0);
  };
  return go(parse(fen), d);
}
/** The square for people: "a1" → 46. */
export const squareNumber = fromAlg;
