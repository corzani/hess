import { Chess, normalizeMove, type Position } from 'chessops/chess';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen';
import { makeSan, makeSanAndPlay, parseSan } from 'chessops/san';
import { ChildNode, Node as PgnNode, makePgn, parsePgn, startingPosition, type Game, type PgnNodeData } from 'chessops/pgn';
import { makeUci, parseUci } from 'chessops/util';
import { stdUci } from '../../shared/moves.ts';

export interface TreeNode {
  id: number; ply: number; fen: string; san: string; uci: string;
  parent: TreeNode | null; children: TreeNode[];
}
export interface GameTree { root: TreeNode; headers: Map<string, string> }

let nextId = 1;

export function posOf(fen: string): Position { return Chess.fromSetup(parseFen(fen).unwrap()).unwrap(); }

export function newTree(fen = INITIAL_FEN, headers = new Map<string, string>()): GameTree {
  const pos = posOf(fen);
  const ply = (pos.fullmoves - 1) * 2 + (pos.turn === 'black' ? 1 : 0);
  return { headers, root: { id: nextId++, ply, fen: makeFen(pos.toSetup()), san: '', uci: '', parent: null, children: [] } };
}

/** Aggiunge (o ritrova) la mossa sotto `parent`. */
export function addMove(parent: TreeNode, uci: string): TreeNode | null {
  const pos = posOf(parent.fen);
  const raw = parseUci(uci);
  if (!raw) return null;
  const m = normalizeMove(pos, raw);
  if (!pos.isLegal(m)) return null;
  const std = stdUci(pos, m);
  const found = parent.children.find(c => c.uci === std);
  if (found) return found;
  const san = makeSanAndPlay(pos, m);
  const n: TreeNode = { id: nextId++, ply: parent.ply + 1, fen: makeFen(pos.toSetup()), san, uci: std, parent, children: [] };
  parent.children.push(n);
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
export function walkPv(fen: string, ply: number, pv: string[], max = 99): PvStep[] {
  const pos = posOf(fen);
  const out: PvStep[] = [];
  for (const uci of pv.slice(0, max)) {
    const raw = parseUci(uci);
    if (!raw) break;
    const m = normalizeMove(pos, raw);
    if (!pos.isLegal(m)) break;
    const san = makeSanAndPlay(pos, m);
    out.push({ uci, san, fen: makeFen(pos.toSetup()), ply: ++ply });
  }
  return out;
}
export function sanOf(fen: string, uci: string): string {
  const pos = posOf(fen), raw = parseUci(uci);
  if (!raw) return uci;
  const m = normalizeMove(pos, raw);
  return pos.isLegal(m) ? makeSan(pos, m) : uci;
}

const FIG: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
/** Figurine al posto delle lettere: si leggono in qualunque lingua. */
export const fig = (san: string) => san.replace(/[KQRBN]/g, c => FIG[c]);
/** Numero di mossa da mostrare prima di un semitratto; `force` per la prima di una riga. */
export const moveNo = (ply: number, force = false) =>
  ply % 2 === 1 ? `${(ply + 1) / 2}.` : force ? `${ply / 2}…` : '';

/** `wrap` rende reattivo l'albero PRIMA di riempirlo: così `nodo.parent` e il nodo raggiunto dalla radice sono lo stesso oggetto. */
export function treeFromPgn(g: Game<PgnNodeData>, wrap: (t: GameTree) => GameTree = t => t): GameTree {
  const start = startingPosition(g.headers).unwrap();
  const tree = wrap(newTree(makeFen(start.toSetup()), g.headers));
  const stack: [PgnNode<PgnNodeData>, TreeNode][] = [[g.moves, tree.root]];
  while (stack.length) {
    const [src, dst] = stack.pop()!;
    const pos = posOf(dst.fen);
    for (const c of src.children) {
      const m = parseSan(pos, c.data.san);
      const n = m && addMove(dst, makeUci(m));
      if (n) stack.push([c, n]);
    }
  }
  return tree;
}

export function readPgn(text: string): Game<PgnNodeData>[] {
  return parsePgn(text).filter(g => g.moves.children.length || g.headers.has('FEN'));
}

export function toPgn(t: GameTree): string {
  const moves = new PgnNode<PgnNodeData>();
  const copy = (src: TreeNode, dst: PgnNode<PgnNodeData>) => {
    for (const c of src.children) { const n = new ChildNode<PgnNodeData>({ san: c.san }); dst.children.push(n); copy(c, n); }
  };
  copy(t.root, moves);
  const headers = new Map(t.headers);
  if (t.root.fen !== INITIAL_FEN) { headers.set('SetUp', '1'); headers.set('FEN', t.root.fen); }
  return makePgn({ headers, moves });
}
