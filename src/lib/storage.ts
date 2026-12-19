/** Browser-profile keys that had Italian names until December 2026: moved once to their English names, nothing lost. */
const RENAMED: [old: string, now: string][] = [['chess-gui-gioco', 'chess-gui-game'], ['chess-gui-gioca', 'chess-gui-play'], ['chess-gui-variante-', 'chess-gui-variant-']];

export function migrateStorage(store: Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>) {
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => k !== null);
  for (const k of keys) {
    const r = RENAMED.find(([old]) => old.endsWith('-') ? k.startsWith(old) : k === old);
    if (!r) continue;
    const now = r[1] + k.slice(r[0].length), v = store.getItem(k);
    if (store.getItem(now) === null && v !== null) store.setItem(now, v);
    store.removeItem(k);
  }
}
