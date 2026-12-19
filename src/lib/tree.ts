import { openingOfLine } from '../../shared/openings.ts';
import { rulesFor, type GameId, type GameRecord, type RecordNode, type Rules } from '../../shared/games/index.ts';

export interface TreeNode {
  id: number; ply: number; fen: string; san: string; uci: string;
  parent: TreeNode | null; children: TreeNode[];
}
export interface GameTree { game: GameId; root: TreeNode; headers: Map<string, string> }

let nextId = 1;

export const rulesOf = (t: GameTree) => rulesFor(t.game);

/** Eccezione se la posizione non è valida. */
export function newTree(r: Rules, fen = r.start, headers = new Map<string, string>()): GameTree {
  const std = r.fen(fen);
  return { game: r.id, headers, root: { id: nextId++, ply: r.ply(std), fen: std, san: '', uci: '', parent: null, children: [] } };
}

/** Aggiunge (o ritrova) la mossa sotto `parent`. */
export function addMove(r: Rules, parent: TreeNode, uci: string): TreeNode | null {
  const step = r.play(parent.fen, uci);
  if (!step) return null;
  const found = parent.children.find(c => c.uci === step.uci);
  if (found) return found;
  parent.children.push({ id: nextId++, ply: parent.ply + 1, fen: step.fen, san: step.san, uci: step.uci, parent, children: [] });
  return parent.children.at(-1)!;
}

export function pathTo(n: TreeNode): TreeNode[] {
  const out: TreeNode[] = [];
  for (let c: TreeNode | null = n; c; c = c.parent) out.unshift(c);
  return out;
}
export function mainline(root: TreeNode): TreeNode[] {
  const out = [root];
  while (out.at(-1)!.children[0]) out.push(out.at(-1)!.children[0]);
  return out;
}

export interface PvStep { uci: string; san: string; fen: string; ply: number }
/** Variante del motore in notazione leggibile, con la posizione dopo ogni mossa. */
export function walkPv(r: Rules, fen: string, ply: number, pv: string[], max = 99): PvStep[] {
  const out: PvStep[] = [];
  for (const uci of pv.slice(0, max)) {
    const step = r.play(fen, uci);
    if (!step) break;
    fen = step.fen;
    out.push({ uci, san: step.san, fen, ply: ++ply });
  }
  return out;
}
/** La mossa scritta per le persone; se non è legale, com'è arrivata. */
export const sanOf = (r: Rules, fen: string, uci: string): string => r.play(fen, uci)?.san ?? uci;
/** Come sanOf, già pronta da mostrare. */
export const nameOf = (r: Rules, fen: string, uci: string): string => r.show(sanOf(r, fen, uci));

/** Numero di mossa da mostrare prima di un semitratto; `force` per la prima di una riga. */
export const moveNo = (ply: number, force = false) =>
  ply % 2 === 1 ? `${(ply + 1) / 2}.` : force ? `${ply / 2}…` : '';

/** `wrap` rende reattivo l'albero PRIMA di riempirlo: così `nodo.parent` e il nodo raggiunto dalla radice sono lo stesso oggetto. */
export function treeFromRecord(r: Rules, g: GameRecord, wrap: (t: GameTree) => GameTree = t => t): GameTree {
  if (!g.start) throw new Error('posizione iniziale non valida');
  const tree = wrap(newTree(r, g.start, g.headers));
  const stack: [RecordNode[], TreeNode][] = [[g.moves, tree.root]];
  while (stack.length) {
    const [src, dst] = stack.pop()!;
    for (const c of src) {
      const uci = r.fromSan(dst.fen, c.san);
      const n = uci && addMove(r, dst, uci);
      if (n) stack.push([c.children, n]);
    }
  }
  return tree;
}

export function toRecord(t: GameTree): GameRecord {
  const copy = (n: TreeNode): RecordNode[] => n.children.map(c => ({ san: c.san, children: copy(c) }));
  return { headers: t.headers, start: t.root.fen, moves: copy(t.root) };
}
export const writeTree = (t: GameTree) => rulesOf(t).writeGame(toRecord(t));
/** Per copiare: negli scacchi il PGN dice anche l'apertura della linea principale, come su Lichess (se non lo diceva già).
 *  Non nel salvataggio, altrimenti il nome resterebbe quello vecchio anche cambiando le mosse. */
export function exportTree(t: GameTree): string {
  const r = toRecord(t);
  if (t.game === 'chess' && !t.headers.has('Opening') && !t.headers.has('ECO')) {
    const o = openingOfLine(mainline(t.root).map(n => n.fen)).opening;
    if (o) r.headers = new Map([...t.headers, ['ECO', o.eco], ['Opening', o.name]]);
  }
  return rulesOf(t).writeGame(r);
}
