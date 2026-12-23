import { EventEmitter } from 'node:events';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { cores, exists, readText, setAside, writeText } from '#host/sys.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import type { GameId } from '../shared/games/types.ts';
import { attempt, err, ok, type Result } from '../shared/fp.ts';

const OLD_NAME = 'motori.json';

interface Common {
  readonly id: string; readonly name: string; readonly path: string; readonly args?: readonly string[]; readonly slot: number;
  /** catalogue entry it comes from */
  readonly source?: string; readonly version?: string; readonly build?: string;
  readonly maxThreads?: number; readonly nodes?: number;
  /** the user's choices; absent = automatic */
  readonly threads?: number; readonly hash?: number;
  readonly stockfish?: boolean;
  /** the game it knows; absent = chess */
  readonly game?: GameId;
  /** how it talks, when not like the app: UCI_Variant, ranks from 0 */
  readonly dialect?: Dialect;
  /** the test found that "eval" is missing or changed format */
  readonly noEval?: boolean;
}
/** A program of its own. */
export type EngineEntry = Common & { readonly net?: never; readonly options?: Readonly<Record<string, string>> };
/** A Leela net: it runs on lc0's executable, with its own weights file. */
export type NetEntry = Common & { readonly net: string; readonly options: Readonly<Record<string, string> & { WeightsFile: string }> };
/** An engine ready for use. With Leela each net is an entry of its own, on the same executable. */
export type Entry = EngineEntry | NetEntry;
/** An entry before it gets its colour. */
export type NewEntry = Entry extends infer T ? T extends Entry ? Omit<T, 'slot'> : never : never;

export interface Runtime { readonly path: string; readonly version?: string; readonly build?: string }
export type TbSetId = '345' | '6';
export interface Data {
  readonly threads: number; readonly hash: number; readonly engines: readonly Entry[]; readonly lc0?: Runtime;
  /** catalogue entries the user removed while keeping the file (Fairy-Stockfish for one game): not put back automatically */
  readonly declined?: readonly string[];
  /** Syzygy tablebases fully installed; next = how far an interrupted download got (it resumes from there) */
  readonly tablebase?: { readonly sets: readonly TbSetId[]; readonly next?: { readonly set: TbSetId; readonly i: number } };
}

/** Where the data folder's own files are, and whether they are on disk. Paths inside the folder are saved relative:
 *  the folder can be moved. */
export interface Disk {
  readonly dir: string;
  available(e: Entry): boolean;
  /** Is this file next to the entry's executable? (a net given as EvalFile) */
  beside(e: Entry, name: string): boolean;
}
export const absIn = (dir: string, p: string) => (isAbsolute(p) ? p : join(dir, p));
export const relIn = (dir: string, p: string) => (p.startsWith(dir + sep) ? p.slice(dir.length + 1) : p);
/** Installed by the app (in engines/ or nets/), so the app may delete it. */
export const ownedIn = (dir: string, p: string) => [join(dir, 'engines') + sep, join(dir, 'nets') + sep].some(d => absIn(dir, p).startsWith(d));

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStrings = (x: unknown) => Array.isArray(x) && x.every(s => typeof s === 'string');
const optional = (x: unknown, type: 'string' | 'boolean') => x === undefined || typeof x === type;
/** The net is a file beside the engine: a bare name, never a path. */
const validDialect = (d: unknown) => d === undefined || (isObj(d) && optional(d.variant, 'string')
  && (d.evalFile === undefined || (typeof d.evalFile === 'string' && /^[\w.-]+$/.test(d.evalFile) && !d.evalFile.startsWith('.')))
  && optional(d.ranksFromZero, 'boolean') && optional(d.usi, 'boolean') && optional(d.hub, 'boolean'));
function validEntry(e: unknown): e is Entry {
  if (!isObj(e) || typeof e.id !== 'string' || typeof e.path !== 'string') return false;
  if (!validDialect(e.dialect)) return false;
  if (e.args !== undefined && !isStrings(e.args)) return false;
  if (e.options !== undefined && !(isObj(e.options) && Object.values(e.options).every(v => typeof v === 'string'))) return false;
  return e.net === undefined || (typeof e.net === 'string' && isObj(e.options) && typeof e.options.WeightsFile === 'string');
}
/** engines.json read back, checked: what is not in the expected shape is refused whole (and set aside by the caller). */
export function parseData(text: string, defaults: Data): Result<Data> {
  const json = attempt(() => JSON.parse(text) as unknown);
  if (!json.ok) return err(json.error.message);
  if (!isObj(json.value)) return err('not an object');
  const d = { ...defaults, ...json.value } as Record<string, unknown>;
  if (!Array.isArray(d.engines) || !d.engines.every(validEntry)) return err('wrong engines');
  if (!(typeof d.threads === 'number' && d.threads >= 1) || !(typeof d.hash === 'number' && d.hash >= 1)) return err('wrong threads or hash');
  if (d.declined !== undefined && !isStrings(d.declined)) return err('wrong declined');
  return ok(d as unknown as Data);
}

/** Fixed colour per engine: the least used of the eight. */
export function freeSlot(engines: readonly Entry[]) {
  const use = (n: number) => engines.filter(e => e.slot === n).length;
  return [1, 2, 3, 4, 5, 6, 7, 8].reduce((a, b) => (use(b) < use(a) ? b : a));
}
/** The entry added, or put in place of the one with its id (keeping its colour). */
export function withEntry(d: Data, e: NewEntry): Data {
  const old = d.engines.find(x => x.id === e.id);
  const entry = { ...e, slot: old?.slot ?? freeSlot(d.engines) } as Entry;
  return { ...d, engines: old ? d.engines.map(x => (x === old ? entry : x)) : [...d.engines, entry] };
}
export const withoutEntry = (d: Data, id: string): Data => ({ ...d, engines: d.engines.filter(e => e.id !== id) });

/** Persistent list of the user's engines, in their data folder. Changes go through update; emits "change". */
export class Registry extends EventEmitter implements Disk {
  readonly dir: string;
  private current: Data;
  private readonly file: string;

  constructor(dir: string, legacy?: string) {
    super();
    this.setMaxListeners(0);
    this.dir = dir;
    this.file = join(dir, 'engines.json');
    const defaults: Data = { threads: Math.max(1, Math.floor(cores() * 0.6)), hash: 256, engines: [] };
    this.current = defaults;
    // Until December 2026 the list was called motori.json: it is read once, and the next save writes engines.json.
    const old = readText(this.file) === null && readText(join(dir, OLD_NAME)) !== null;
    const from = old ? join(dir, OLD_NAME) : this.file, text = readText(from);
    if (text !== null) {
      const d = parseData(text, defaults);
      if (d.ok) this.current = d.value;
      else setAside(from); // not lost, but it does not block startup either
    } else if (legacy && exists(legacy)) this.importLegacy(legacy);
  }

  get data(): Data { return this.current; }

  /** The project's engines.json: handy in development, absent from the distributed executable. */
  private importLegacy(file: string) {
    const old = JSON.parse(readText(file) ?? '{}') as { threads: number; hash: number; engines: { id: string; name: string; path: string; args?: string[] }[] };
    const engines = old.engines.map((e, i): Entry => ({ ...e, path: resolve(file, '..', e.path), slot: i + 1, stockfish: e.id === 'stockfish' })).filter(e => exists(e.path));
    this.update(d => ({ ...d, threads: old.threads, hash: old.hash, engines }), 'quietly');
  }

  abs(p: string) { return absIn(this.dir, p); }
  rel(p: string) { return relIn(this.dir, p); }
  owns(p: string) { return ownedIn(this.dir, p); }
  /** The executable is there, and so are its weights: a net's, or those given to any engine as an option. */
  available(e: Entry) {
    const weights = e.options?.WeightsFile;
    return exists(this.abs(e.path)) && (!weights || exists(this.abs(weights)));
  }

  beside(e: Entry, name: string) { return exists(join(dirname(this.abs(e.path)), name)); }

  /** The one way to change the list: a pure function of the old one. Saved, and told to whoever listens
   *  (quietly: for intermediate steps that do not change what the engines use). */
  update(f: (d: Data) => Data, how: 'tell' | 'quietly' = 'tell') {
    this.current = f(this.current);
    writeText(this.file, JSON.stringify(this.current, null, 2));
    if (how === 'tell') this.emit('change');
  }
  put(e: NewEntry) { this.update(d => withEntry(d, e)); }
  remove(id: string) { this.update(d => withoutEntry(d, id)); }
  /** Tells the listeners again, without changes (the session restarts what depends on the list). */
  commit() { this.update(d => d); }
}
