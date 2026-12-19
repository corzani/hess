import type { RecordNode } from './types.ts';

/**
 * PGN reader that does not know the moves: it takes them as words. Used for games other than chess,
 * where chessops' reader drops whatever does not look like a chess move.
 * It understands headers, { } and ; comments, ( ) variations, $n, move numbers and results.
 */
export interface RawGame { headers: Map<string, string>; moves: RecordNode[] }

/** Results: chess and similar; in draughts (PDN) a win is worth 2 and a draw 1 each. */
const RESULT = /^(1-0|0-1|1\/2-1\/2|2-0|0-2|1-1|\*)$/;
const NUMBER = /^\d+\.+$/;

export function parseRawPgn(text: string): RawGame[] {
  const games: RawGame[] = [];
  let headers = new Map<string, string>(), root: RecordNode[] = [], started = false;
  // Variation stack: each level remembers where to add the next move and the move to start again from.
  let stack: { list: RecordNode[]; last: RecordNode | null; before: RecordNode[] }[] = [{ list: root, last: null, before: root }];
  const finish = () => {
    if (started) games.push({ headers, moves: root });
    headers = new Map(); root = []; started = false; stack = [{ list: root, last: null, before: root }];
  };
  const TOKEN = /\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]|\{[^}]*\}|;[^\n]*|\(|\)|[^\s(){}[\];]+/g;
  for (const [tok, key, value] of text.matchAll(TOKEN)) {
    if (key !== undefined) {
      if (root.length) finish();
      headers.set(key, value.replace(/\\(.)/g, '$1')); started = true;
      continue;
    }
    if (tok[0] === '{' || tok[0] === ';') continue;
    const top = stack.at(-1)!;
    if (tok === '(') { stack.push({ list: top.before, last: null, before: top.before }); continue; }
    if (tok === ')') { if (stack.length > 1) stack.pop(); continue; }
    if (RESULT.test(tok)) { if (stack.length === 1) finish(); continue; }
    if (NUMBER.test(tok) || tok.startsWith('$')) continue;
    const san = tok.replace(/^\d+\.+/, '').replace(/[!?]+$/, '');
    if (!san) continue;
    const node: RecordNode = { san, children: [] };
    top.list.push(node); top.before = top.list; top.list = node.children; top.last = node;
    started = true;
  }
  if (started) finish();
  return games;
}
