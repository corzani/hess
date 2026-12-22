import type { NonEmpty } from '../../shared/fp.ts';
import { openingOfLine } from '../../shared/openings.ts';
import { rulesFor, type GameId, type GameRecord, type RecordNode, type Rules } from '../../shared/games/index.ts';
import { t } from '../../shared/i18n.ts';

export interface TreeNode {
  id: number; ply: number; fen: string; san: string; uci: string;
  parent: TreeNode | null; children: TreeNode[];
}
export interface GameTree { game: GameId; root: TreeNode; headers: Map<string, string> }

let nextId = 1;

export const rulesOf = (t: GameTree) => rulesFor(t.game);

/** Throws if the position is not valid. */
export function newTree(r: Rules, fen = r.start, headers = new Map<string, string>()): GameTree {
  const std = r.fen(fen);
  return { game: r.id, headers, root: { id: nextId++, ply: r.ply(std), fen: std, san: '', uci: '', parent: null, children: [] } };
}

/** Adds (or finds again) the move under `parent`. */
export function addMove(r: Rules, parent: TreeNode, uci: string): TreeNode | null {
  const step = r.play(parent.fen, uci);
  if (!step) return null;
  const found = parent.children.find(c => c.uci === step.uci);
  if (found) return found;
  parent.children.push({ id: nextId++, ply: parent.ply + 1, fen: step.fen, san: step.san, uci: step.uci, parent, children: [] });
  return parent.children.at(-1)!;
}

/** From the root to n: never empty, the first is the root. */
export function pathTo(n: TreeNode): NonEmpty<TreeNode> {
  const out: NonEmpty<TreeNode> = [n];
  for (let c = n.parent; c; c = c.parent) out.unshift(c);
  return out;
}
/** The main line from root: never empty. */
export function mainline(root: TreeNode): NonEmpty<TreeNode> {
  const out: NonEmpty<TreeNode> = [root];
  for (let n = root.children[0]; n; n = n.children[0]) out.push(n);
  return out;
}

export interface PvStep { uci: string; san: string; fen: string; ply: number }
/** Engine line in readable notation, with the position after each move. */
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
/** The move written for people; if it is not legal, as it arrived. */
export const sanOf = (r: Rules, fen: string, uci: string): string => r.play(fen, uci)?.san ?? uci;
/** Like sanOf, ready to show. */
export const nameOf = (r: Rules, fen: string, uci: string): string => r.show(sanOf(r, fen, uci));

/** Move number to show before a ply; `force` for the first one of a line. */
export const moveNo = (ply: number, force = false) =>
  ply % 2 === 1 ? `${(ply + 1) / 2}.` : force ? `${ply / 2}…` : '';

/** `wrap` makes the tree reactive BEFORE filling it: so `node.parent` and the node reached from the root are the same object. */
export function treeFromRecord(r: Rules, g: GameRecord, wrap: (t: GameTree) => GameTree = t => t): GameTree {
  if (!g.start) throw new Error(t('INVALID_STARTING_POSITION'));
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
/** For copying: in chess the PGN also names the main line's opening, as on Lichess (unless it already did).
 *  Not when saving, otherwise the old name would stay even after changing the moves. */
export function exportTree(t: GameTree, comments: readonly string[] = []): string {
  const r = toRecord(t);
  // comments[i] goes after the main line's move i (the clock of a game against the computer)
  let at = r.moves;
  for (const c of comments) { const n = at[0]; if (!n) break; n.comment = c; at = n.children; }
  if (t.game === 'chess' && !t.headers.has('Opening') && !t.headers.has('ECO')) {
    const o = openingOfLine(mainline(t.root).map(n => n.fen)).opening;
    if (o) r.headers = new Map([...t.headers, ['ECO', o.eco], ['Opening', o.name]]);
  }
  return rulesOf(t).writeGame(r);
}
