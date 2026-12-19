import { EventEmitter } from 'node:events';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { cores, exists, readText, setAside, writeText } from '#host/sys.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import type { GameId } from '../shared/games/types.ts';

const OLD_NAME = 'motori.json';

/** An engine ready for use. With Leela each net is an entry of its own, on the same executable. */
export interface Entry {
  id: string; name: string; path: string; args?: string[]; slot: number;
  /** catalogue entry it comes from */
  source?: string; version?: string; build?: string; net?: string;
  options?: Record<string, string>; maxThreads?: number; nodes?: number;
  /** the user's choices; absent = automatic */
  threads?: number; hash?: number;
  stockfish?: boolean;
  /** the game it knows; absent = chess */
  game?: GameId;
  /** how it talks, when not like the app: UCI_Variant, ranks from 0 */
  dialect?: Dialect;
  /** the test found that "eval" is missing or changed format */
  noEval?: boolean;
}
export interface Runtime { path: string; version?: string; build?: string }
interface Data {
  threads: number; hash: number; engines: Entry[]; lc0?: Runtime;
  /** catalogue entries the user removed while keeping the file (Fairy-Stockfish for one game): not put back automatically */
  declined?: string[];
  /** Syzygy tablebases fully installed; next = how far an interrupted download got (it resumes from there) */
  tablebase?: { sets: ('345' | '6')[]; next?: { set: '345' | '6'; i: number } };
}

/** Persistent list of the user's engines, in their data folder. Emits "change". */
export class Registry extends EventEmitter {
  readonly dir: string;
  data: Data;
  private file: string;

  constructor(dir: string, legacy?: string) {
    super();
    this.setMaxListeners(0);
    this.dir = dir;
    this.file = join(dir, 'engines.json');
    this.data = { threads: Math.max(1, Math.floor(cores() * 0.6)), hash: 256, engines: [] };
    // Until December 2026 the list was called motori.json: it is read once, and the next save writes engines.json.
    const old = readText(this.file) === null && readText(join(dir, OLD_NAME)) !== null;
    const text = readText(old ? join(dir, OLD_NAME) : this.file);
    if (text !== null) {
      try {
        const d = { ...this.data, ...JSON.parse(text) } as Data;
        if (!Array.isArray(d.engines) || !d.engines.every(e => e && typeof e.id === 'string' && typeof e.path === 'string') || !(d.threads >= 1) || !(d.hash >= 1)) throw new Error('wrong shape');
        this.data = d;
      }
      catch { setAside(old ? join(dir, OLD_NAME) : this.file); } // not lost, but it does not block startup either
    } else if (legacy && exists(legacy)) this.importLegacy(legacy);
  }

  /** The project's engines.json: handy in development, absent from the distributed executable. */
  private importLegacy(file: string) {
    const old = JSON.parse(readText(file)!) as { threads: number; hash: number; engines: { id: string; name: string; path: string; args?: string[] }[] };
    const engines = old.engines.map((e, i): Entry => ({ ...e, path: resolve(file, '..', e.path), slot: i + 1, stockfish: e.id === 'stockfish' })).filter(e => exists(e.path));
    this.data = { ...this.data, threads: old.threads, hash: old.hash, engines };
    this.save();
  }

  /** Paths inside the data folder are saved relative: the folder can be moved. */
  abs(p: string) { return isAbsolute(p) ? p : join(this.dir, p); }
  rel(p: string) { return p.startsWith(this.dir + sep) ? p.slice(this.dir.length + 1) : p; }
  owns(p: string) { return this.abs(p).startsWith(join(this.dir, 'engines') + sep) || this.abs(p).startsWith(join(this.dir, 'nets') + sep); }
  available(e: Entry) { return exists(this.abs(e.path)) && (!e.options?.WeightsFile || exists(this.abs(e.options.WeightsFile))); }

  /** Fixed colour per engine: the least used of the eight. */
  freeSlot() {
    const use = (n: number) => this.data.engines.filter(e => e.slot === n).length;
    return [1, 2, 3, 4, 5, 6, 7, 8].reduce((a, b) => (use(b) < use(a) ? b : a));
  }
  put(e: Omit<Entry, 'slot'>) {
    const i = this.data.engines.findIndex(x => x.id === e.id);
    if (i >= 0) this.data.engines[i] = { ...e, slot: this.data.engines[i].slot };
    else this.data.engines.push({ ...e, slot: this.freeSlot() });
    this.commit();
  }
  remove(id: string) { this.data.engines = this.data.engines.filter(e => e.id !== id); this.commit(); }
  commit() { this.save(); this.emit('change'); }
  /** Saves without telling anyone: for intermediate steps that do not change what the engines use. */
  save() {
    writeText(this.file, JSON.stringify(this.data, null, 2));
  }
}
