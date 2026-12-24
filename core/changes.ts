/** What the engine manager decides, as pure functions: (list, request) → new list, plus the files that may go.
 *  Nothing here touches the disk or the network; the manager does that with the answers. */
import { join } from 'node:path';
import type { ClientMsg, OptionDef } from '../shared/types.ts';
import { cleanOption } from '../shared/uci.ts';
import { defined } from '../shared/fp.ts';
import { ENGINES, compareVersions, ours, siblings, type CatalogEngine } from './catalog.ts';
import { absIn, ownedIn, relIn, withEntry, withoutEntry, type Data, type Disk, type Entry, type TbSetId } from './registry.ts';

/** A new list, and the paths it no longer needs: they are deleted only if nothing else still uses them (see unusedHome). */
export interface Change { readonly data: Data; readonly trash: readonly string[] }
const same = (data: Data): Change => ({ data, trash: [] });

export const LC0_ID = 'lc0';
const lc0Of = () => ENGINES.find(e => e.nets);

/** The app folder holding an installed file ("engines/fairy-14.0.1-abc"), or null for files elsewhere. */
export function homeOf(dir: string, path: string): string | null {
  if (!ownedIn(dir, path)) return null;
  const [kind = '', first] = relIn(dir, absIn(dir, path)).split(/[\\/]/);
  return first ? join(kind, first) : null;
}
/** Every path the list relies on: executables, weights, lc0. */
const usedPaths = (d: Data) => [...d.engines.flatMap(e => (e.net ? [e.path, e.options.WeightsFile] : [e.path])), ...(d.lc0 ? [d.lc0.path] : [])];
/** The folder to delete for a path that is no longer wanted: only one the app installed, and only if no entry still uses it. */
export function unusedHome(d: Data, dir: string, path: string): string | null {
  const home = homeOf(dir, path);
  return home && !usedPaths(d).some(p => homeOf(dir, p) === home) ? home : null;
}

export const undeclined = (d: Data, id: string): Data =>
  d.declined?.includes(id) ? { ...d, declined: d.declined.filter(x => x !== id) } : d;
const declined = (d: Data, id: string): Data => ({ ...d, declined: [...new Set([...(d.declined ?? []), id])] });

/** The same program already installed by the app for another game, in this version: it is used without downloading. */
export const reusable = (d: Data, disk: Disk, c: CatalogEngine, version: string, build: string): Entry | undefined =>
  siblings(c).flatMap(x => d.engines.filter(e => e.id === x.id))
    .find(e => e.version === version && e.build === build && ownedIn(disk.dir, e.path) && disk.available(e));

/** An executable that passed its test becomes the entry of c (or lc0, which the nets run on). An update keeps the
 *  user's settings; the old file is offered for deletion. path is relative to the data folder when inside it. */
export function adopted(d: Data, c: CatalogEngine, path: string, name: string, version: string | undefined, build: string | undefined, noEval = false): Change {
  if (c.nets) {
    const old = d.lc0?.path;
    return {
      data: { ...d, lc0: { path, ...defined({ version, build }) }, engines: d.engines.map(e => (e.net ? { ...e, path } : e)) },
      trash: old ? [old] : [],
    };
  }
  const old = d.engines.find(e => e.id === c.id);
  const entry = {
    id: c.id, name, path, source: c.id, stockfish: c.id === 'stockfish',
    ...defined({ version, build, game: c.game, dialect: c.dialect, noEval: noEval || undefined, options: old?.options, threads: old?.threads, hash: old?.hash }),
  };
  return { data: withEntry(d, entry), trash: old ? [old.path] : [] };
}

/** At startup: a new game served by a file already installed (Fairy-Stockfish for the chess variants) is installed
 *  right away, unless the user removed it on purpose; and two copies of the same program (from before sharing) become one. */
export function shared(d: Data, disk: Disk): Change {
  const owned = (e: Entry) => ownedIn(disk.dir, e.path);
  const find = (data: Data, id: string) => data.engines.find(e => e.id === id);
  const added = ENGINES.reduce((data, c) => {
    if (find(data, c.id) || data.declined?.includes(c.id)) return data;
    const have = siblings(c).map(x => find(data, x.id)).find(e => e && owned(e) && disk.available(e));
    if (!have) return data;
    // A net the catalogue gives as EvalFile is used only if it is already beside the file (an older install may lack it).
    const net = c.dialect?.evalFile, dialect = net && c.dialect && !disk.beside(have, net) ? (({ evalFile: _, ...rest }) => rest)(c.dialect) : c.dialect;
    return withEntry(data, { id: c.id, name: have.name, path: have.path, source: c.id, ...defined({ version: have.version, build: have.build, game: c.game, dialect, noEval: have.noEval }) });
  }, d);
  return ENGINES.reduce<Change>((ch, c) => {
    const main = c.same === undefined ? undefined : find(ch.data, c.same), dup = find(ch.data, c.id);
    if (!main || !dup || main.path === dup.path || main.version !== dup.version || main.build !== dup.build) return ch;
    if (!owned(main) || !owned(dup) || !disk.available(main)) return ch;
    return { data: withEntry(ch.data, { ...dup, path: main.path }), trash: [...ch.trash, dup.path] };
  }, same(added));
}

/** At startup: the engines of the app's own project (our Fairy-Stockfish) that the app installed in a version older
 *  than the one tested with this app. They are updated without asking: the rules in the page come from the same
 *  release, and an older engine may not know the newer variants. One per file (the others using it follow), each with
 *  the build it has. usable = installed by the app and still there; tested gives the version tested for a build
 *  (none known = left alone). A version newer than the tested one (tried by the user) stays. */
export function stale(d: Data, usable: (e: Entry) => boolean, tested: (c: CatalogEngine, build: string) => string | undefined): { id: string; build: string }[] {
  const seen = new Set<string>();
  return ENGINES.flatMap(c => {
    const e = d.engines.find(x => x.id === c.id), file = c.same ?? c.id;
    if (!ours(c) || !e?.version || !usable(e) || seen.has(file)) return [];
    const build = e.build ?? c.builds[0]?.id, want = build && tested(c, build);
    if (!build || !want || compareVersions(e.version, want) >= 0) return [];
    seen.add(file);
    return [{ id: c.id, build }];
  });
}

/** Removing an entry (by its id, or a net by the net's id). With Leela go the nets that run on it. A program shared by
 *  several games, removed from one, is remembered as declined there. null = nothing to remove. */
export function removed(d: Data, id: string): Change | null {
  if (id === LC0_ID) {
    const nets = d.engines.filter(e => e.net !== undefined);
    const { lc0, ...rest } = d;
    return { data: { ...rest, engines: d.engines.filter(e => !e.net) }, trash: [...(lc0 ? [lc0.path] : []), ...nets.flatMap(e => (e.net ? [e.options.WeightsFile] : []))] };
  }
  const e = d.engines.find(x => x.id === id || x.net === id);
  if (!e) return null;
  const c = ENGINES.find(x => x.id === e.id);
  const data = withoutEntry(c && siblings(c).length > 1 ? declined(d, c.id) : d, e.id);
  return { data, trash: [e.net ? e.options.WeightsFile : e.path] };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(v)));
/** A setting given as a number (null = back to automatic): kept within its limits; anything else means automatic. */
const choice = (v: number | null, lo: number, hi: number) => (v === null || !Number.isFinite(v) ? undefined : clamp(v, lo, hi));
type Config = Extract<ClientMsg, { t: 'mgr-config' }>;
/** The user's settings for an engine. def = the declared option being changed, if any; an unknown option changes nothing. */
export function configured(d: Data, m: Config, def: OptionDef | undefined, cpus: number): Data | null {
  const e = d.engines.find(x => x.id === m.id);
  if (!e || (m.option && !def)) return null;
  const { threads, hash, options, ...rest } = e;
  const t = m.threads === undefined ? threads : choice(m.threads, 1, cpus);
  const h = m.hash === undefined ? hash : choice(m.hash, 16, 65536);
  const next: Record<string, string> = { ...options };
  if (m.option && def) {
    const v = m.option.value === null ? def.def : cleanOption(def, m.option.value);
    if (v === def.def) delete next[def.name];
    else if (v !== null) next[def.name] = v;
  }
  const entry = { ...rest, ...defined({ threads: t, hash: h }), ...(options || m.option ? { options: next } : {}) } as Entry;
  return { ...d, engines: d.engines.map(x => (x === e ? entry : x)) };
}
/** Back to automatic: only a net keeps its weights. */
export function reset(d: Data, id: string): Data | null {
  const e = d.engines.find(x => x.id === id);
  if (!e) return null;
  const { threads: _t, hash: _h, options: _o, ...rest } = e;
  const entry = (e.net ? { ...rest, options: { WeightsFile: e.options.WeightsFile } } : rest) as Entry;
  return { ...d, engines: d.engines.map(x => (x === e ? entry : x)) };
}
/** The shared threads and memory, within limits (nonsense = the default). */
export const withSettings = (d: Data, threads: number, hash: number, cpus: number): Data =>
  ({ ...d, threads: Math.min(cpus, Math.max(1, Math.trunc(threads) || 1)), hash: Math.min(65536, Math.max(16, Math.trunc(hash) || 256)) });

// Tablebases: the sets in order of size; 6 pieces need those up to 5.
const TB_ORDER: readonly TbSetId[] = ['345', '6'];
/** Where a download of set resumes: the next file after the last one in place. */
export const tbFrom = (d: Data, set: TbSetId) => (d.tablebase?.next?.set === set ? d.tablebase.next.i : 0);
/** One more file of the set in place. */
export const tbFileDone = (d: Data, set: TbSetId, i: number): Data =>
  ({ ...d, tablebase: { sets: d.tablebase?.sets ?? [], next: { set, i } } });
/** The whole set in place. */
export const tbSetDone = (d: Data, set: TbSetId): Data =>
  ({ ...d, tablebase: { sets: TB_ORDER.filter(x => x === set || d.tablebase?.sets.includes(x)) } });
/** Removing a set takes the bigger ones along (no 6 pieces without those up to 5). gone = the sets whose files may go. */
export function tbRemoved(d: Data, set: TbSetId): { data: Data; gone: TbSetId[] } {
  const gone = TB_ORDER.slice(TB_ORDER.indexOf(set));
  const sets = (d.tablebase?.sets ?? []).filter(s => !gone.includes(s));
  const next = d.tablebase?.next && !gone.includes(d.tablebase.next.set) ? d.tablebase.next : undefined;
  const { tablebase: _, ...rest } = d;
  return { data: sets.length || next ? { ...rest, tablebase: { sets, ...defined({ next }) } } : rest, gone };
}
