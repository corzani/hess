import { t } from '../shared/i18n.ts';
import { loadFfish } from '#host/ffish.ts';
import { gameDef, rulesFor, type GameId, type Rules } from '../shared/games/index.ts';

/** A game's rules, loading ffish if needed. */
export async function rulesReady(game: GameId): Promise<Rules> {
  if (gameDef(game).ffish) await loadFfish();
  return rulesFor(game);
}

/** Replays the moves: an engine that receives an illegal or finished position may segfault. */
export function replay(r: Rules, fen: string, moves: string[]) {
  const start = r.fen(fen), fens = [start];
  for (const u of moves) {
    const s = r.play(fens.at(-1)!, u);
    if (!s || s.uci !== u) throw new Error(t('ILLEGAL_MOVE_MOVE', { move: u }));
    fens.push(s.fen);
  }
  const last = fens.at(-1)!;
  return { start, fens, last, black: r.turn(last) === 'black', end: r.ending(last) };
}
