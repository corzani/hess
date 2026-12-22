import { draughts, toAlg, toHubPos, uciSquares } from './draughts.ts';
import { isNonEmpty } from '../fp.ts';

/**
 * Hub protocol (Scan and the other international draughts engines) ↔ UCI, line by line.
 * Hub: "hub" → id/param…/wait; "set-param"; "init" → ready; "pos pos=<51 characters> moves=\"…\"";
 * "level move-time=<s>"; "go think|analyze"; "info … score=<men> pv=\"32-28 …\""; "done move=… ponder=…".
 * Moves: 32-28, and for captures from x to x captured pieces (28x19x23). Inside the app: algebraic squares
 * (see draughts.ts), with captured pieces in number order.
 *
 * State is kept per process: the first "isready" is "init", later ones "ping"; and in analysis Scan's final move
 * ("done") is not the best but a quick one, so the answer is the first move of the main line.
 */
/** white: the side to move in the last position sent (for the clock). */
export interface HubState { init?: boolean; best?: string; white?: boolean }

export function moveToHub(uci: string): string {
  const [f, t, ...caps] = uciSquares(uci);
  return caps.length ? [f, t, ...caps].join('x') : `${f}-${t}`;
}
export function moveFromHub(m: string): string {
  const [f = 0, t = 0, ...caps] = m.split(/[-x]/).map(Number);
  return [f, t, ...caps.sort((a, z) => a - z)].map(toAlg).join('');
}
const HUB_MOVE = /^\d{1,2}[-x]\d{1,2}(x\d{1,2})*$/;

/** "name=Scan version=3.0 author=\"Fabien Letouzey\"" → pairs */
function pairs(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, k = '', q, v] of text.matchAll(/([^\s=]+)(?:=(?:"([^"]*)"|(\S+)))?/g)) out.set(k, q ?? v ?? '');
  return out;
}
const quote = (v: string) => (/^[^\s="]+$/.test(v) ? v : `"${v}"`);

/** Hash in MB ↔ Scan's tt-size: 2^tt-size entries of 16 bytes. */
const ttSize = (mb: number) => Math.min(30, Math.max(16, Math.round(Math.log2((mb * 2 ** 20) / 16))));
const mbOf = (tt: number) => Math.max(1, Math.round((2 ** tt * 16) / 2 ** 20));
const NAMES: Record<string, string> = { threads: 'Threads', 'tt-size': 'Hash' };
const HIDDEN = new Set(['variant', 'ponder']);

function position(words: string[], st: HubState): string {
  const at = words.indexOf('moves');
  const fen = words[1] === 'startpos' ? draughts.start : words.slice(2, at < 0 ? undefined : at).join(' ');
  const moves = at < 0 ? [] : words.slice(at + 1);
  // Hub only needs the position; moves matter only for repetitions: those since the last capture or man move.
  let base = draughts.fen(fen), cur = base, tail: string[] = [];
  for (const m of moves) {
    const step = draughts.play(cur, m);
    if (!step) break;
    const reversible = !step.fen.includes(':H0:'); // king moved without capturing
    tail = reversible ? [...tail, m] : [];
    cur = step.fen;
    if (!reversible) base = cur;
  }
  st.white = draughts.turn(cur) === 'white';
  return `pos pos=${toHubPos(base)}${tail.length ? ` moves="${tail.map(moveToHub).join(' ')}"` : ''}`;
}

/** The app's UCI line → Hub lines. */
export function toHub(line: string, st: HubState): string {
  const w = line.trim().split(/\s+/);
  switch (w[0]) {
    case 'uci': return 'hub';
    case 'ucinewgame': return 'new-game';
    case 'isready':
      if (st.init) return 'ping';
      st.init = true;
      // International draughts rules, whatever scan.ini says.
      return 'set-param name=variant value=normal\ninit';
    case 'setoption': {
      const v = w.indexOf('value'), name = w.slice(2, v < 0 ? undefined : v).join(' '), value = v < 0 ? '' : w.slice(v + 1).join(' ');
      if (name === 'Threads') return `set-param name=threads value=${value}`;
      if (name === 'Hash') return `set-param name=tt-size value=${ttSize(Number(value))}`;
      if (name.startsWith('UCI_') || name === 'MultiPV') return '';
      return `set-param name=${quote(name)} value=${quote(value)}`;
    }
    case 'position': return position(w, st);
    case 'go': {
      delete st.best;
      const num = (k: string) => { const v = w[w.indexOf(k) + 1]; return w.includes(k) && v !== undefined ? Number(v) : null; };
      const mine = num(st.white === false ? 'btime' : 'wtime'), inc = num(st.white === false ? 'binc' : 'winc') ?? 0;
      // A clock: Hub engines are given a time per move, as a person would share it out: a 25th of what is left plus most of the increment, never more than half.
      const fromClock = mine !== null ? Math.max(50, Math.min(mine / 2, mine / 25 + inc * .8)) : null;
      const ms = num('movetime') ?? fromClock, nodes = num('nodes'), depth = num('depth');
      // Hub does not count nodes: Scan does a few million per second, so a matching time.
      const time = ms !== null ? ms / 1000 : nodes !== null ? Math.min(60, Math.max(0.05, nodes / 2e6)) : null;
      const level = [time !== null && `level move-time=${time}`, depth !== null && `level depth=${depth}`].filter(Boolean);
      // Always "analyze": no opening book, and every search step sends its line.
      return [...level, 'go analyze'].join('\n');
    }
    case 'stop': return 'stop';
    case 'quit': return 'quit';
    default: return line;
  }
}

/** Hub line from the engine → UCI line for the app. */
export function fromHub(line: string, st: HubState): string {
  const sp = line.indexOf(' '), cmd = sp < 0 ? line.trim() : line.slice(0, sp), p = pairs(sp < 0 ? '' : line.slice(sp + 1));
  switch (cmd) {
    case 'id': return `id name ${[p.get('name'), p.get('version')].filter(Boolean).join(' ')}`;
    case 'wait': return 'uciok';
    case 'ready': case 'pong': return 'readyok';
    case 'param': {
      const name = p.get('name') ?? '', value = p.get('value') ?? '', type = p.get('type');
      if (HIDDEN.has(name)) return 'info string';
      const ui = NAMES[name] ?? name;
      if (name === 'tt-size') return `option name Hash type spin default ${mbOf(Number(value))} min ${mbOf(16)} max ${mbOf(30)}`;
      if (type === 'bool') return `option name ${ui} type check default ${value}`;
      if (type === 'int') return `option name ${ui} type spin default ${value} min ${p.get('min') ?? 0} max ${p.get('max') ?? 2 ** 31 - 1}`;
      if (type === 'enum') return `option name ${ui} type combo default ${value}${(p.get('values') ?? '').split(/\s+/).map(v => ` var ${v}`).join('')}`;
      return `option name ${ui} type string default ${value || '<empty>'}`;
    }
    case 'info': {
      const out = ['info'];
      const depth = p.get('depth');
      if (depth !== undefined) out.push('depth', depth);
      const s = Number(p.get('score'));
      if (p.has('score') && Number.isFinite(s)) {
        // Score in men, from the side to move. ±99.xx = game ends within (100 − xx) plies.
        if (Math.abs(s) >= 99) { const plies = Math.max(1, Math.round(10000 - Math.abs(s) * 100)); out.push('score mate', String(Math.sign(s) * Math.ceil(plies / 2))); }
        else out.push('score cp', String(Math.round(s * 100)));
      }
      const nodes = p.get('nodes');
      if (nodes !== undefined) out.push('nodes', nodes);
      if (p.has('time')) out.push('time', String(Math.round(Number(p.get('time')) * 1000)));
      if (p.has('nps')) out.push('nps', String(Math.round(Number(p.get('nps')) * 1e6)));
      const pv = (p.get('pv') ?? '').split(/\s+/).filter(m => HUB_MOVE.test(m)).map(moveFromHub);
      if (isNonEmpty(pv)) { out.push('pv', ...pv); st.best = pv[0]; }
      return out.join(' ');
    }
    case 'done': {
      const m = p.get('move'), done = m && HUB_MOVE.test(m) ? moveFromHub(m) : undefined, best = st.best ?? done;
      const ponder = p.get('ponder');
      delete st.best;
      if (!best) return 'bestmove (none)';
      // The expected reply counts only if the move is exactly the one of "done".
      return `bestmove ${best}${best === done && ponder && HUB_MOVE.test(ponder) ? ` ponder ${moveFromHub(ponder)}` : ''}`;
    }
    case 'error': return `info string engine error: ${p.get('message') ?? ''}`;
    default: return `info string ${line}`;
  }
}
