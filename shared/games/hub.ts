import { draughts, toHubPos, uciSquares } from './draughts.ts';

/**
 * Protocollo Hub (Scan e gli altri motori di dama internazionale) ↔ UCI, riga per riga.
 * Hub: "hub" → id/param…/wait; "set-param"; "init" → ready; "pos pos=<51 caratteri> moves=\"…\"";
 * "level move-time=<s>"; "go think|analyze"; "info … score=<pedine> pv=\"32-28 …\""; "done move=… ponder=…".
 * Mosse: 32-28, e per le prese partenza x arrivo x pezzi presi (28x19x23). Dentro l'app: case algebriche
 * (vedi draughts.ts), con i pezzi presi in ordine di numero.
 *
 * Serve uno stato per processo: il primo "isready" è "init", i successivi "ping"; e in analisi la mossa finale
 * di Scan ("done") non è la migliore ma una mossa rapida, quindi si risponde con la prima della linea principale.
 */
export interface HubState { init?: boolean; best?: string }

export function moveToHub(uci: string): string {
  const [f, t, ...caps] = uciSquares(uci);
  return caps.length ? [f, t, ...caps].join('x') : `${f}-${t}`;
}
export function moveFromHub(m: string): string {
  const n = m.split(/[-x]/).map(Number), [f, t, ...caps] = n;
  return [f, t, ...caps.sort((a, z) => a - z)].map(alg).join('');
}
const alg = (n: number) => { const r = Math.floor((n - 1) / 5), c = 2 * ((n - 1) % 5) + (r % 2 === 0 ? 1 : 0); return 'abcdefghij'[c] + (10 - r); };
const HUB_MOVE = /^\d{1,2}[-x]\d{1,2}(x\d{1,2})*$/;

/** "name=Scan version=3.0 author=\"Fabien Letouzey\"" → coppie */
function pairs(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, k, q, v] of text.matchAll(/([^\s=]+)(?:=(?:"([^"]*)"|(\S+)))?/g)) out.set(k, q ?? v ?? '');
  return out;
}
const quote = (v: string) => (/^[^\s="]+$/.test(v) ? v : `"${v}"`);

/** Hash in MB ↔ tt-size di Scan: 2^tt-size voci da 16 byte. */
const ttSize = (mb: number) => Math.min(30, Math.max(16, Math.round(Math.log2((mb * 2 ** 20) / 16))));
const mbOf = (tt: number) => Math.max(1, Math.round((2 ** tt * 16) / 2 ** 20));
const NAMES: Record<string, string> = { threads: 'Threads', 'tt-size': 'Hash' };
const HIDDEN = new Set(['variant', 'ponder']);

function position(words: string[]): string {
  const at = words.indexOf('moves');
  const fen = words[1] === 'startpos' ? draughts.start : words.slice(2, at < 0 ? undefined : at).join(' ');
  const moves = at < 0 ? [] : words.slice(at + 1);
  // A Hub basta la posizione; le mosse servono solo per le ripetizioni: quelle dall'ultima presa o pedina mossa.
  let base = draughts.fen(fen), cur = base, tail: string[] = [];
  for (const m of moves) {
    const step = draughts.play(cur, m);
    if (!step) break;
    const reversible = !step.fen.includes(':H0:'); // dama mossa senza prendere
    tail = reversible ? [...tail, m] : [];
    cur = step.fen;
    if (!reversible) base = cur;
  }
  return `pos pos=${toHubPos(base)}${tail.length ? ` moves="${tail.map(moveToHub).join(' ')}"` : ''}`;
}

/** Riga UCI dell'app → righe Hub. */
export function toHub(line: string, st: HubState): string {
  const w = line.trim().split(/\s+/);
  switch (w[0]) {
    case 'uci': return 'hub';
    case 'ucinewgame': return 'new-game';
    case 'isready':
      if (st.init) return 'ping';
      st.init = true;
      // Le regole della dama internazionale, qualunque cosa dica scan.ini.
      return 'set-param name=variant value=normal\ninit';
    case 'setoption': {
      const v = w.indexOf('value'), name = w.slice(2, v < 0 ? undefined : v).join(' '), value = v < 0 ? '' : w.slice(v + 1).join(' ');
      if (name === 'Threads') return `set-param name=threads value=${value}`;
      if (name === 'Hash') return `set-param name=tt-size value=${ttSize(Number(value))}`;
      if (name.startsWith('UCI_') || name === 'MultiPV') return '';
      return `set-param name=${quote(name)} value=${quote(value)}`;
    }
    case 'position': return position(w);
    case 'go': {
      st.best = undefined;
      const num = (k: string) => { const i = w.indexOf(k); return i < 0 ? null : Number(w[i + 1]); };
      const ms = num('movetime'), nodes = num('nodes'), depth = num('depth');
      // Hub non conta i nodi: Scan ne fa qualche milione al secondo, quindi un tempo corrispondente.
      const time = ms !== null ? ms / 1000 : nodes !== null ? Math.min(60, Math.max(0.05, nodes / 2e6)) : null;
      const level = [time !== null && `level move-time=${time}`, depth !== null && `level depth=${depth}`].filter(Boolean);
      // Sempre "analyze": niente libro delle aperture, e ogni passo della ricerca manda la sua linea.
      return [...level, 'go analyze'].join('\n');
    }
    case 'stop': return 'stop';
    case 'quit': return 'quit';
    default: return line;
  }
}

/** Riga Hub del motore → riga UCI per l'app. */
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
      if (p.has('depth')) out.push('depth', p.get('depth')!);
      const s = Number(p.get('score'));
      if (p.has('score') && Number.isFinite(s)) {
        // Punteggio in pedine, dal lato di chi muove. ±99.xx = fine della partita fra (100 − xx) semimosse.
        if (Math.abs(s) >= 99) { const plies = Math.max(1, Math.round(10000 - Math.abs(s) * 100)); out.push('score mate', String(Math.sign(s) * Math.ceil(plies / 2))); }
        else out.push('score cp', String(Math.round(s * 100)));
      }
      if (p.has('nodes')) out.push('nodes', p.get('nodes')!);
      if (p.has('time')) out.push('time', String(Math.round(Number(p.get('time')) * 1000)));
      if (p.has('nps')) out.push('nps', String(Math.round(Number(p.get('nps')) * 1e6)));
      const pv = (p.get('pv') ?? '').split(/\s+/).filter(m => HUB_MOVE.test(m)).map(moveFromHub);
      if (pv.length) { out.push('pv', ...pv); st.best = pv[0]; }
      return out.join(' ');
    }
    case 'done': {
      const m = p.get('move'), done = m && HUB_MOVE.test(m) ? moveFromHub(m) : undefined, best = st.best ?? done;
      const ponder = p.get('ponder');
      st.best = undefined;
      if (!best) return 'bestmove (none)';
      // La risposta attesa vale solo se la mossa è proprio quella di "done".
      return `bestmove ${best}${best === done && ponder && HUB_MOVE.test(ponder) ? ` ponder ${moveFromHub(ponder)}` : ''}`;
    }
    case 'error': return `info string errore del motore: ${p.get('message') ?? ''}`;
    default: return `info string ${line}`;
  }
}
