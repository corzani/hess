import { makePgn, Node as PgnNode, ChildNode, type PgnNodeData } from 'chessops/pgn';
import type { Board } from 'ffish-es6';
import { ff, withBoard } from './ffish.ts';
import { parseRawPgn } from './pgn.ts';
import type { Ending, GameRecord, RecordNode, Rules, Side } from './types.ts';
import { fenToSfen, isSfen, moveFromUsi, sfenFromText, squareFromUsi } from './usi.ts';
import { t } from '../i18n.ts';

/**
 * Shogi with Fairy-Stockfish's rules (ffish). Sente ("white" for the app) is at the bottom and moves first.
 * Positions as Fairy-Stockfish writes them (pieces in hand in brackets), moves "c3c4", "b2h8+", "P@e5";
 * SFEN, USI, KIF and CSA are converted at the boundary (see usi.ts). Moves for people in Hodges notation ("P-7f").
 */
const V = 'shogi';
export const SHOGI_START = 'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL[] w - - 0 1';
const MOVE = /^(?:([a-i][1-9])|([RBGSNLP])@)([a-i][1-9])(\+?)$/;
const other = (s: Side): Side => (s === 'white' ? 'black' : 'white');
const turnOf = (fen: string): Side => (fen.split(' ')[1] === 'b' ? 'black' : 'white');
/**
 * Legal moves. ffish allows mating by dropping a pawn (uchifuzume), which is forbidden in shogi:
 * those moves are removed here.
 */
function legal(b: Board): string[] {
  const all = (b.legalMoves() || '').split(' ').filter(Boolean);
  return all.filter(m => {
    if (!m.startsWith('P@')) return true;
    b.push(m);
    const mate = b.isCheck() && !b.legalMoves();
    b.pop();
    return !mate;
  });
}

function valid(text: string): string {
  const raw = text.trim();
  const fen = isSfen(raw) ? sfenFromText(raw) : raw;
  const board = fen.split(' ')[0].replace(/\[.*$/, '');
  if (board.split('/').length !== 9 || ff().validateFen(fen, V) !== 1) throw new Error(t('INVALID_SHOGI_POSITION'));
  return withBoard(V, fen, b => b.fen());
}

/** The side that cannot move has lost (in practice: mate; shogi has no stalemate). */
function positionEnd(b: Board, turn: Side): Ending | null {
  if (!legal(b).length) return { winner: other(turn), why: b.isCheck() ? 'CHECKMATE' : 'NO_LEGAL_MOVE_SIDE_TO_MOVE' };
  return null;
}

const PIECE = { '歩': 'P', '香': 'L', '桂': 'N', '銀': 'S', '金': 'G', '角': 'B', '飛': 'R' } as const;
const CSA_PIECE: Record<string, string> = { FU: 'P', KY: 'L', KE: 'N', GI: 'S', KI: 'G', KA: 'B', HI: 'R' };
const CSA_PROMOTED = new Set(['TO', 'NY', 'NK', 'NG', 'UM', 'RY']);
const KANJI = '一二三四五六七八九';
const digit = (c: string) => '１２３４５６７８９'.indexOf(c) + 1 || Number(c) || 0;

/** A KIF move line ("７六歩(77)", "同　歩(33)", "５五角打", "２二角成(88)") → USI move. */
function kifMove(text: string, last: string): string | null {
  let rest = text.trim(), to: string;
  if (rest.startsWith('同')) { if (!last) return null; to = last; rest = rest.slice(1).replace(/^[\s　]+/, ''); }
  else {
    const f = digit(rest[0]), r = KANJI.indexOf(rest[1]) + 1 || digit(rest[1]);
    if (!f || !r) return null;
    to = `${f}${'abcdefghi'[r - 1]}`; rest = rest.slice(2);
  }
  const from = /\((\d)(\d)\)/.exec(rest), body = rest.replace(/\(.*$/, '').trim();
  if (body.endsWith('打') || !from) {
    const p = PIECE[body[0] as keyof typeof PIECE];
    return p ? `${p}*${to}` : null;
  }
  const promote = body.endsWith('成') && !body.endsWith('不成');
  return `${from[1]}${'abcdefghi'[Number(from[2]) - 1]}${to}${promote ? '+' : ''}`;
}

/** KIF: "key：value" headers and numbered moves. Main line only; no handicap or drawn start positions. */
function readKif(text: string): GameRecord {
  const headers = new Map<string, string>();
  const moves: string[] = [];
  let last = '', start: string | null = SHOGI_START;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('*') || line.startsWith('#')) continue;
    if (line.startsWith('変化')) break;
    const h = /^([^：:]+)[：:](.*)$/.exec(line);
    if (h && !/^\d/.test(line)) {
      const [k, v] = [h[1].trim(), h[2].trim()];
      if (k === '先手' || k === '下手') headers.set('White', v);
      else if (k === '後手' || k === '上手') headers.set('Black', v);
      else if (k === '棋戦') headers.set('Event', v);
      else if (k === '開始日時') headers.set('Date', v.split(/\s/)[0].replace(/\//g, '.'));
      else if (k === '手合割' && v !== '平手') start = null;
      else if (k.endsWith('持駒')) start = null; // drawn position (BOD): not read
      continue;
    }
    const m = /^(\d+)\s+(\S+(?:\s\S+)?)/.exec(line);
    if (!m) continue;
    const word = m[2].replace(/\s*\(\s*\d+:[\d:/ ]*\)\s*$/, ''); // the time "( 0:00/00:00:00)", not the square "(77)"
    const usi = kifMove(word, last);
    if (!usi) break; // 投了, 中断, 詰み…: end of the game
    last = usi.replace('+', '').slice(-2);
    moves.push(moveFromUsi(usi));
  }
  return { headers, start, moves: chain(moves) };
}

/** CSA: "+7776FU", "-0055KA"; for promotions the piece written is the one after the move. */
function readCsa(text: string): GameRecord {
  const headers = new Map<string, string>(), lines = text.split(/\r?\n/).flatMap(l => l.split(','));
  let start: string | null = SHOGI_START;
  const raw: string[] = [];
  for (const l of lines.map(x => x.trim())) {
    if (l.startsWith('N+')) headers.set('White', l.slice(2));
    else if (l.startsWith('N-')) headers.set('Black', l.slice(2));
    else if (l.startsWith('$EVENT:')) headers.set('Event', l.slice(7));
    else if (/^P[1-9]/.test(l) || /^P[+-]/.test(l)) start = null; // drawn position: not read
    else if (/^[+-]\d{4}[A-Z]{2}/.test(l)) raw.push(l);
  }
  const moves: string[] = [];
  if (start) withBoard(V, start, b => {
    for (const l of raw) {
      const from = l.slice(1, 3), to = l.slice(3, 5), code = l.slice(5, 7);
      const usiTo = `${to[0]}${'abcdefghi'[Number(to[1]) - 1]}`;
      let uci: string;
      if (from === '00') uci = `${CSA_PIECE[code]}@${squareFromUsi(usiTo)}`;
      else {
        uci = squareFromUsi(`${from[0]}${'abcdefghi'[Number(from[1]) - 1]}`) + squareFromUsi(usiTo);
        if (CSA_PROMOTED.has(code) && legal(b).includes(uci + '+')) uci += '+';
      }
      if (!legal(b).includes(uci)) break;
      b.push(uci); moves.push(uci);
    }
  });
  return { headers, start, moves: chain(moves) };
}
const chain = (moves: string[]): RecordNode[] => {
  const root: RecordNode[] = [];
  let at = root;
  for (const san of moves) { const n: RecordNode = { san, children: [] }; at.push(n); at = n.children; }
  return root;
};

export const shogi: Rules = {
  id: 'shogi',
  start: SHOGI_START,
  isFen: text => !text.includes('\n') && (isSfen(text) || (/^[\w+/]+\[[A-Za-z+-]*\] [wb]( |$)/.test(text.trim()) && text.split(' ')[0].replace(/\[.*$/, '').split('/').length === 9)),
  fen: valid,
  turn: turnOf,
  ply(fen) {
    const f = fen.split(' '), full = Number(f[5]) || 1;
    return (full - 1) * 2 + (f[1] === 'b' ? 1 : 0);
  },
  play(fen, uci) {
    if (!MOVE.test(uci)) return null;
    return withBoard(V, fen, b => {
      if (!legal(b).includes(uci)) return null;
      const san = b.sanMove(uci, ff().Notation.SHOGI_HODGES);
      b.push(uci);
      return { uci, san, fen: b.fen() };
    });
  },
  dests(fen) {
    const out = new Map<string, string[]>();
    for (const m of withBoard(V, fen, legal)) {
      const x = MOVE.exec(m);
      if (!x) continue;
      const from = x[1] ?? `${x[2]}@`, list = out.get(from) ?? [];
      if (!list.includes(x[3])) list.push(x[3]);
      out.set(from, list);
    }
    return out;
  },
  /** ['+', ''] if there is a choice, ['+'] if promotion is compulsory, [] if there is none. */
  promotions(fen, from, to) {
    const all = withBoard(V, fen, legal), plain = all.includes(from + to), up = all.includes(from + to + '+');
    return up ? (plain ? ['+', ''] : ['+']) : [];
  },
  squares(uci) { const m = MOVE.exec(uci); return m ? [m[1] ?? m[3], m[3]] : null; },
  isCheck: fen => withBoard(V, fen, b => b.isCheck()),
  ending: fen => withBoard(V, fen, b => positionEnd(b, turnOf(fen))),
  outcome(fens, moves) {
    const last = fens.at(-1)!;
    return withBoard(V, fens[0], b => {
      if (moves.length) b.pushMoves(moves.join(' '));
      const end = positionEnd(b, turnOf(last));
      if (end || !b.isGameOver(true)) return end;
      const r = b.result(true);
      const winner: Side | null = r === '1-0' ? 'white' : r === '0-1' ? 'black' : null;
      // Sennichite: the same position four times is a draw, but whoever repeats giving check every time loses.
      return winner ? { winner, why: 'REPEATED_PERPETUAL_CHECK_FORBIDDEN' } : { winner: null, why: 'SENNICHITE_SAME_POSITION_FOUR_TIMES' };
    });
  },
  passTurn: fen => fen.replace(/ ([wb]) /, (_, c) => (c === 'w' ? ' b ' : ' w ')),
  show: san => san,
  fromSan(fen, san) {
    if (shogi.play(fen, san)) return san;
    const n = ff().Notation;
    for (const notation of [n.SHOGI_HODGES, n.SHOGI_HODGES_NUMBER, n.SHOGI_HOSKING, n.SAN]) {
      const uci = withBoard(V, fen, b => (b.pushSan(san, notation) ? b.moveStack().split(' ').at(-1)! : null));
      if (uci) return uci;
    }
    const usi = moveFromUsi(san); // also USI's "7g7f" and "P*5e"
    return usi !== san && shogi.play(fen, usi) ? usi : null;
  },
  readGames(text) {
    if (/手合割|^\s*1\s+[１-９1-9同]/m.test(text) && /[歩香桂銀金角飛玉王]/.test(text)) return [readKif(text)];
    if (/^\s*(V2|PI|[+-]\d{4}[A-Z]{2})/m.test(text)) return [readCsa(text)];
    const line = text.trim();
    if (isSfen(line.replace(/\s+moves\s.*$/, ''))) {
      const [pos, moves = ''] = line.split(/\s+moves\s+/);
      let start: string | null = null;
      try { start = valid(pos); } catch { /* invalid */ }
      return [{ headers: new Map(), start, moves: chain(moves.split(/\s+/).filter(Boolean).map(moveFromUsi)) }];
    }
    return parseRawPgn(text).filter(g => g.moves.length || g.headers.has('FEN')).map(g => {
      let start: string | null = null;
      try { start = valid(g.headers.get('FEN') ?? SHOGI_START); } catch { /* invalid FEN */ }
      return { headers: g.headers, start, moves: g.moves };
    });
  },
  writeGame(g) {
    const moves = new PgnNode<PgnNodeData>();
    const copy = (src: RecordNode[], dst: PgnNode<PgnNodeData>) => {
      for (const c of src) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c.children, n); }
    };
    copy(g.moves, moves);
    const headers = new Map(g.headers);
    headers.set('Variant', 'shogi');
    if (g.start && g.start !== SHOGI_START) { headers.set('SetUp', '1'); headers.set('FEN', g.start); } else { headers.delete('SetUp'); headers.delete('FEN'); }
    return makePgn({ headers, moves });
  },
  shareFen: fenToSfen,
};
