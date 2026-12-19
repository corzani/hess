/** Tablebase Syzygy: i finali con pochi pezzi risolti per intero. Si scaricano da Lichess, file per file, ognuno con il suo SHA-256. */
import { join } from 'node:path';
import SYZYGY from './syzygy.json' with { type: 'json' };
import type { Entry, Registry } from './registry.ts';

export type TbSet = '345' | '6';
/** nome, byte, SHA-256 */
export type TbFile = [string, number, string];
export type TbTables = Record<TbSet, TbFile[]>;
export const TABLES = SYZYGY as TbTables;
export const TB_BASE = 'https://tablebase.lichess.ovh/tables/standard/';

export const TB_SETS: { id: TbSet; men: number; name: string; about: string }[] = [
  { id: '345', men: 5, name: 'Finali fino a 5 pezzi', about: 'Tutti i finali con 3, 4 o 5 pezzi, re compresi. Bastano per la maggior parte delle partite.' },
  { id: '6', men: 6, name: 'Finali con 6 pezzi', about: 'Molto grandi: servono 160 GB liberi e ore di download. Richiedono quelle fino a 5 pezzi.' },
];
/** Dove sta un file nel sito di Lichess: risultato (WDL) e distanza (DTZ) in cartelle diverse. */
export const tbUrl = (base: string, set: TbSet, name: string) =>
  `${base}${set === '345' ? '3-4-5' : '6'}-${name.endsWith('.rtbw') ? 'wdl' : 'dtz'}/${name}`;

export const tbDir = (reg: Registry) => join(reg.dir, 'tablebase');
/** Quanti pezzi coprono le tablebase installate per intero (0 = nessuna). */
export const tbMen = (reg: Registry) => Math.max(0, ...(reg.data.tablebase?.sets ?? []).map(s => TB_SETS.find(x => x.id === s)!.men));

/** Le opzioni con cui si avvia un motore di scacchi quando ci sono le tablebase (Stockfish e gli altri: SyzygyPath; Leela: SyzygyPaths).
 *  Non a Maia, che deve sbagliare come una persona, né a chi ne ha indicate altre. */
export function tbOptions(reg: Registry, e: Entry): Record<string, string> {
  if (!tbMen(reg) || (e.game ?? 'chess') !== 'chess' || e.nodes || e.options?.SyzygyPath || e.options?.SyzygyPaths) return {};
  const dir = tbDir(reg);
  return { SyzygyPath: dir, SyzygyPaths: dir };
}
