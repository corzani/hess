/** Syzygy tablebases: endgames with few pieces fully solved. Downloaded from Lichess, file by file, each with its SHA-256. Names are English keys. */
import { join } from 'node:path';
import SYZYGY from './syzygy.json' with { type: 'json' };
import type { Entry, Registry } from './registry.ts';
import type { Key } from '../shared/i18n.ts';

export type TbSet = '345' | '6';
/** nome, byte, SHA-256 */
export type TbFile = [string, number, string];
export type TbTables = Record<TbSet, TbFile[]>;
export const TABLES = SYZYGY as TbTables;
export const TB_BASE = 'https://tablebase.lichess.ovh/tables/standard/';

export const TB_SETS: { id: TbSet; men: number; name: Key; about: Key }[] = [
  { id: '345', men: 5, name: 'ENDGAMES_UP_TO_5_PIECES', about: 'EVERY_ENDGAME_WITH_3_4' },
  { id: '6', men: 6, name: 'ENDGAMES_WITH_6_PIECES', about: 'VERY_BIG_THEY_NEED_160' },
];
/** Where a file is on the Lichess site: result (WDL) and distance (DTZ) in different folders. */
export const tbUrl = (base: string, set: TbSet, name: string) =>
  `${base}${set === '345' ? '3-4-5' : '6'}-${name.endsWith('.rtbw') ? 'wdl' : 'dtz'}/${name}`;

export const tbDir = (reg: Registry) => join(reg.dir, 'tablebase');
/** How many pieces the installed tablebases fully cover (0 = none). */
export const tbMen = (reg: Registry) => Math.max(0, ...(reg.data.tablebase?.sets ?? []).map(s => TB_SETS.find(x => x.id === s)!.men));

/** The options a chess engine starts with when tablebases are present (Stockfish and the others: SyzygyPath; Leela: SyzygyPaths).
 *  Not for Maia, which must make mistakes like a person, nor for engines given other ones. */
export function tbOptions(reg: Registry, e: Entry): Record<string, string> {
  if (!tbMen(reg) || (e.game ?? 'chess') !== 'chess' || e.nodes || e.options?.SyzygyPath || e.options?.SyzygyPaths) return {};
  const dir = tbDir(reg);
  return { SyzygyPath: dir, SyzygyPaths: dir };
}
