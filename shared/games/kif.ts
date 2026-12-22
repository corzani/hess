/**
 * Shogi for Japanese readers: moves in Japanese notation ("７六歩", "同歩", "５二金右", "２二角成") and games written as
 * KIF (the Kakinoki format most programs read). Positions are the app's (Fairy-Stockfish's): squares a1–i9 seen
 * from Sente, a = file 9, rank 1 = 一 on Gote's side… see usi.ts.
 */
import { withBoard } from './ffish.ts';
import { SHOGI_START } from './shogi.ts';
import { squareToUsi } from './usi.ts';

const NUM = '１２３４５６７８９', KAN = '一二三四五六七八九';
const NAME: Record<string, string> = { p: '歩', l: '香', n: '桂', s: '銀', g: '金', b: '角', r: '飛', k: '玉', '+p': 'と', '+l': '成香', '+n': '成桂', '+s': '成銀', '+b': '馬', '+r': '龍' };
/** In KIF the promoted lance, knight and silver are one character. */
const KIF_NAME: Record<string, string> = { ...NAME, '+l': '杏', '+n': '圭', '+s': '全' };

/** The square in Japanese: "c3" (USI 7g) → "７七". */
export function squareJa(sq: string): string {
  const u = squareToUsi(sq);
  return `${NUM.charAt(Number(u.charAt(0)) - 1)}${KAN.charAt('abcdefghi'.indexOf(u.charAt(1)))}`;
}
/** The pieces on the board: square → piece ("+p" promoted, upper case Sente's). */
function pieces(fen: string): Map<string, string> {
  const out = new Map<string, string>(), rows = (fen.split(' ')[0] ?? '').replace(/\[.*$/, '').split('/');
  rows.forEach((row, i) => {
    let f = 0, plus = false;
    for (const c of row) {
      if (c === '+') { plus = true; continue; }
      if (/\d/.test(c)) { f += Number(c); continue; }
      out.set(`${'abcdefghi'.charAt(f)}${9 - i}`, (plus ? '+' : '') + c);
      f++; plus = false;
    }
  });
  return out;
}
const MOVE = /^(?:([a-i][1-9])|([RBGSNLP])@)([a-i][1-9])(\+?)$/;
const legal = (fen: string) => withBoard('shogi', fen, b => (b.legalMoves() || '').split(' ').filter(Boolean));

/** One move in Japanese notation, with what tells it apart when two pieces can go there. prev: the move before, for 同. */
export function moveJa(fen: string, uci: string, prev = ''): string {
  const [, from, drop, to = '', plus] = MOVE.exec(uci) ?? [];
  if (!to) return uci;
  const board = pieces(fen), all = legal(fen), sente = fen.split(' ')[1] !== 'b';
  const where = prev && MOVE.exec(prev)?.[3] === to ? '同' : squareJa(to);
  if (drop) {
    const kind = drop.toLowerCase();
    // 打 only when a piece of the same kind on the board could also go there.
    const also = all.some(m => { const [, f, , t2] = MOVE.exec(m) ?? []; return f && t2 === to && board.get(f)?.toLowerCase() === kind; });
    return `${where}${NAME[kind]}${also ? '打' : ''}`;
  }
  if (!from) return uci;
  const piece = board.get(from) ?? '', kind = piece.toLowerCase();
  // The others of the same kind and side that could go to the same square.
  const others = [...new Set(all.flatMap(m => { const [, f, , t2] = MOVE.exec(m) ?? []; return f && f !== from && t2 === to && board.get(f) === piece ? [f] : []; }))];
  const word = others.length ? tell(from, to, others, kind, sente) : '';
  const up = all.includes(from + to + '+'), plain = all.includes(from + to);
  const promo = plus ? '成' : up && plain ? '不成' : '';
  return `${where}${NAME[kind] ?? '?'}${word}${promo}`;
}

/**
 * 上 (forward), 引 (back), 寄 (sideways), 直 (straight forward), 右/左 (the rightmost/leftmost from the mover's side),
 * as the rules of Japanese notation want: movement first, then position, then both.
 */
function tell(from: string, to: string, others: string[], kind: string, sente: boolean): string {
  // Coordinates from the mover's side: x grows to its right, y forward.
  const xy = (sq: string) => { const x = sq.charCodeAt(0) - 97, y = Number(sq.slice(1)); return sente ? [x, y] : [8 - x, 10 - y]; };
  const [tx = 0, ty = 0] = xy(to);
  const motion = (sq: string) => { const [x = 0, y = 0] = xy(sq); return y < ty ? (x === tx && !['b', 'r', '+b', '+r'].includes(kind) ? '直' : '上') : y > ty ? '引' : '寄'; };
  const m = motion(from);
  // 直 is a kind of 上: the others moving up count as the same movement when it comes to position.
  const same = (o: string) => motion(o) === m || (m === '直' && motion(o) === '上') || (m === '上' && motion(o) === '直');
  if (!others.some(o => motion(o) === m) && (m === '直' || !others.some(same))) return m;
  const x = (sq: string) => xy(sq)[0] ?? 0, mx = x(from);
  const side = (group: string[]) => (group.every(o => x(o) < mx) ? '右' : group.every(o => x(o) > mx) ? '左' : '');
  const pos = side(others);
  if (pos) return pos;
  const near = side(others.filter(same));
  return near ? near + (m === '直' ? '上' : m) : m;
}

/** A game as KIF: headers, then the main line numbered; the start must be the usual one. */
export function writeKif(headers: ReadonlyMap<string, string>, start: string, moves: readonly string[]): string | null {
  if (start.split(' ')[0] !== SHOGI_START.split(' ')[0] || start.split(' ')[1] !== 'w') return null;
  const out = ['#KIF version=2.0 encoding=UTF-8'];
  const date = headers.get('Date');
  if (date && /^\d{4}\.\d\d\.\d\d$/.test(date)) out.push(`開始日時：${date.replace(/\./g, '/')}`);
  if (headers.get('Event')) out.push(`棋戦：${headers.get('Event')}`);
  out.push('手合割：平手');
  out.push(`先手：${headers.get('White') ?? ''}`, `後手：${headers.get('Black') ?? ''}`);
  out.push('手数----指手---------消費時間--');
  let fen = start, prev = '';
  return withBoard('shogi', start, b => {
    moves.forEach((uci, i) => {
      const [, from, drop, to = '', plus] = MOVE.exec(uci) ?? [];
      const board = pieces(fen), where = prev && MOVE.exec(prev)?.[3] === to ? '同　' : squareJa(to);
      let text: string;
      if (drop) text = `${where}${KIF_NAME[drop.toLowerCase()]}打`;
      else {
        const kind = (board.get(from ?? '') ?? '').toLowerCase(), u = squareToUsi(from ?? '');
        const promotable = !plus && (b.legalMoves() || '').split(' ').includes(`${from}${to}+`);
        text = `${where}${KIF_NAME[kind] ?? '?'}${plus ? '成' : promotable ? '不成' : ''}(${u.charAt(0)}${'abcdefghi'.indexOf(u.charAt(1)) + 1})`;
      }
      out.push(`${String(i + 1).padStart(4)} ${text}`);
      b.push(uci); fen = b.fen(); prev = uci;
    });
    const result = headers.get('Result'), n = moves.length;
    if (result === '1-0' || result === '0-1') out.push(`まで${n}手で${result === '1-0' ? '先手' : '後手'}の勝ち`);
    else if (result === '1/2-1/2') out.push(`まで${n}手で千日手`);
    return out.join('\n') + '\n';
  });
}
