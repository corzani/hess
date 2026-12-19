/** The page's saved preferences and games (keys "chess-gui…").
 *  In the browser localStorage is enough. In the app WebKit writes localStorage to disk about a second late, and what
 *  changed just before closing would be lost: there every change also goes to a file of the data folder (page.json,
 *  through Rust), and at startup that file counts. */

const OURS = 'chess-gui';
type Store = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
export type Saved = Record<string, string>;

/** Our keys and values. */
export function snapshot(s: Store): Saved {
  const keys = Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => k?.startsWith(OURS) ?? false);
  return Object.fromEntries(keys.flatMap(k => { const v = s.getItem(k); return v === null ? [] : [[k, v]]; }));
}
/** Our keys made equal to the saved ones: those missing from the file go. */
export function restore(s: Store, saved: Saved) {
  for (const k of Object.keys(snapshot(s))) if (!(k in saved)) s.removeItem(k);
  for (const [k, v] of Object.entries(saved)) if (s.getItem(k) !== v) s.setItem(k, v);
}
/** The file's content as Rust handed it over: only an object of strings counts. */
export function validSaved(x: unknown): x is Saved {
  return typeof x === 'object' && x !== null && !Array.isArray(x) && Object.values(x).every(v => typeof v === 'string');
}

let saver: ((all: Saved) => Promise<void>) | null = null;
/** the last save handed over: done when everything is written */
let written: Promise<void> = Promise.resolve();
const local = (): Storage | null => { try { return localStorage; } catch { return null; } };
const changed = () => { const s = local(); if (saver && s) written = saver(snapshot(s)); };

export const store = {
  get(k: string): string | null { try { return local()?.getItem(k) ?? null; } catch { return null; } },
  set(k: string, v: string) { try { local()?.setItem(k, v); } catch { /* storage full or not available: never mind */ } changed(); },
  remove(k: string) { try { local()?.removeItem(k); } catch { /* never mind */ } changed(); },
  /** after changes made straight on localStorage (the key migration) */
  changed,
  /** resolves when every change so far is on disk (at once in the browser) */
  written: () => written,
};

/** The file read at startup is put back once per run: a reload (when changing language) must not undo the change just made. */
export function restoreOnce(s: Store | null, saved: unknown, once: Pick<Storage, 'getItem' | 'setItem'> | null) {
  if (s && validSaved(saved) && once?.getItem('chess-gui-restored') !== '1') restore(s, saved);
  once?.setItem('chess-gui-restored', '1');
}
/** In the app, Rust puts the file in window.__pageFile before any script runs (null = no file yet). Done here, on loading,
 *  so that whoever reads the store finds it already in place. */
const pageFile = (globalThis as { __pageFile?: unknown }).__pageFile;
if (pageFile !== undefined) { try { restoreOnce(local(), pageFile, sessionStorage); } catch { /* storage not available */ } }

/** The app: every change from now on is handed to save; the first time (no file yet) what localStorage had goes too. */
export function keepIn(save: (all: Saved) => Promise<void>) {
  saver = save;
  changed();
}
