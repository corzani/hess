import { fenAfter, is960, movesFor960, movesFrom960, posOf } from './chess.ts';
import { fromHub, toHub, type HubState } from './hub.ts';
import { fenToSfen, moveFromUsi, moveToUsi } from './usi.ts';

/**
 * Come parla un motore, se non come l'app. Si applica alle righe in entrata e in uscita del processo,
 * così analisi, domande brevi e avversario non devono saperne nulla.
 *  - variant: il motore conosce più giochi (Fairy-Stockfish): gli si dice quale con UCI_Variant;
 *  - ranksFromZero: per lo xiangqi Pikafish conta le traverse da 0 (a0–i9); l'app, come Fairy-Stockfish, da 1;
 *  - usi: motore di shogi che parla USI (YaneuraOu…): "usi"/"usiok", posizioni SFEN, case "7g7f", paracadutaggi "P*5e",
 *    tempo con "byoyomi". Vedi shared/games/usi.ts.
 *  - hub: motore di dama internazionale che parla Hub (Scan): vedi shared/games/hub.ts. Va avviato con l'argomento "hub".
 * Un motore di scacchi (nessun dialetto) riceve le posizioni del Fischer Random con UCI_Chess960 acceso e l'arrocco
 * scritto "re prende torre", come vuole il protocollo; le sue risposte tornano nella scrittura dell'app.
 */
export interface Dialect { variant?: string; ranksFromZero?: boolean; usi?: boolean; hub?: boolean }
/** Ciò che un dialetto deve ricordare per un processo (Hub: se il motore è già pronto, l'ultima linea). */
export type Talk = HubState & ChessState;
/** Scacchi: se UCI_Chess960 è acceso e, allora, la posizione su cui il motore sta pensando. */
interface ChessState { c960?: boolean; at?: string }

const isChess = (d: Dialect | undefined) => !d || !(d.variant || d.ranksFromZero || d.usi || d.hub);
function toChess(l: string, st: ChessState): string {
  if (!l.startsWith('position fen ')) return l;
  const w = l.split(' '), at = w.indexOf('moves'), fen = w.slice(2, at < 0 ? undefined : at).join(' ');
  const moves = at < 0 ? [] : w.slice(at + 1);
  let c960 = false;
  try { c960 = is960(posOf(fen)); } catch { /* posizione non valida: la giudichi il motore */ }
  const out: string[] = [];
  if (c960 !== !!st.c960) { out.push(`setoption name UCI_Chess960 value ${c960}`); st.c960 = c960; }
  if (!c960) { st.at = undefined; out.push(l); return out.join('\n'); }
  st.at = fenAfter(fen, moves);
  out.push(`position fen ${fen}${moves.length ? ' moves ' + movesFor960(fen, moves).join(' ') : ''}`);
  return out.join('\n');
}
function fromChess(l: string, st: ChessState): string {
  if (!st.c960 || !st.at) return l;
  const w = l.split(' ');
  if (w[0] === 'bestmove') {
    const [best, ponder] = movesFrom960(st.at, [w[1], ...(w[2] === 'ponder' ? [w[3]] : [])].filter(m => MOVE.test(m)));
    if (best) w[1] = best;
    if (ponder) w[3] = ponder;
    return w.join(' ');
  }
  const i = w.indexOf('pv');
  if (w[0] !== 'info' || i < 0) return l;
  return [...w.slice(0, i + 1), ...movesFrom960(st.at, w.slice(i + 1))].join(' ');
}

const MOVE = /^(?:[a-p]\d{1,2}|[A-Z]@)[a-p]\d{1,2}[a-z+]?$/;
const USI_MOVE = /^(?:[1-9][a-i]|[A-Z]\*)[1-9][a-i]\+?$/;
const shift = (uci: string, by: number) => uci.replace(/\d+/g, n => String(Number(n) + by));
/** Le mosse dopo una parola chiave, finché sono mosse. */
function mapAfter(words: string[], key: string, f: (m: string) => string, is = MOVE) {
  let i = words.indexOf(key);
  if (i < 0) return;
  while (++i < words.length && is.test(words[i])) words[i] = f(words[i]);
}

function toUsi(l: string): string {
  if (l === 'uci') return 'usi';
  if (l === 'ucinewgame') return 'usinewgame';
  const w = l.split(' ');
  if (w[0] === 'position' && w[1] === 'fen') {
    const at = w.indexOf('moves'), fen = w.slice(2, at < 0 ? undefined : at).join(' ');
    const moves = at < 0 ? [] : w.slice(at + 1).map(moveToUsi);
    return `position sfen ${fenToSfen(fen)}${moves.length ? ' moves ' + moves.join(' ') : ''}`;
  }
  if (w[0] === 'go') {
    mapAfter(w, 'searchmoves', moveToUsi);
    // USI non ha movetime: lo stesso effetto con un "byoyomi" e niente tempo in banca.
    const i = w.indexOf('movetime');
    if (i >= 0) w.splice(i, 2, 'btime', '0', 'wtime', '0', 'byoyomi', w[i + 1]);
    return w.join(' ');
  }
  return l;
}
function fromUsi(l: string): string {
  if (l.trim() === 'usiok') return 'uciok';
  if (!(l.startsWith('info ') || l.startsWith('bestmove '))) return l;
  // "bestmove resign" o "win": nessuna mossa da giocare.
  if (/^bestmove (resign|win)\b/.test(l)) return 'bestmove (none)';
  const w = l.split(' ');
  for (const k of ['pv', 'currmove', 'refutation', 'bestmove', 'ponder']) mapAfter(w, k, moveFromUsi, USI_MOVE);
  // "score mate +": matto senza distanza nota.
  const m = w.indexOf('mate');
  if (m >= 0 && (w[m + 1] === '+' || w[m + 1] === '-')) w[m + 1] = w[m + 1] === '+' ? '99' : '-99';
  return w.join(' ');
}

/** Riga che l'app manda al motore; vuota = niente da mandare. */
export function toEngine(d: Dialect | undefined, line: string, talk: Talk = {}): string {
  if (d?.hub) return line.split('\n').map(l => toHub(l, talk)).filter(Boolean).join('\n');
  if (d?.usi) return line.split('\n').map(toUsi).join('\n');
  if (isChess(d)) return line.split('\n').map(l => toChess(l, talk)).join('\n');
  if (!d?.ranksFromZero) return line;
  return line.split('\n').map(l => {
    if (!l.startsWith('position ') && !l.startsWith('go ')) return l;
    const w = l.split(' ');
    mapAfter(w, 'moves', m => shift(m, -1)); mapAfter(w, 'searchmoves', m => shift(m, -1));
    return w.join(' ');
  }).join('\n');
}

/** Riga che il motore manda all'app. */
export function fromEngine(d: Dialect | undefined, line: string, talk: Talk = {}): string {
  if (d?.hub) return fromHub(line, talk);
  if (d?.usi) return fromUsi(line);
  if (isChess(d)) return fromChess(line, talk);
  if (!d?.ranksFromZero || !(line.startsWith('info ') || line.startsWith('bestmove '))) return line;
  const w = line.split(' ');
  for (const k of ['pv', 'currmove', 'refutation', 'bestmove', 'ponder']) mapAfter(w, k, m => shift(m, 1));
  return w.join(' ');
}
