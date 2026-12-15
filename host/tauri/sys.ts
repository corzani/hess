import { invoke } from '@tauri-apps/api/core';
import type { CpuTarget } from '../../core/catalog.ts';
import { machine } from './machine.ts';
import { basename } from './path.ts';

/** Le stesse funzioni di host/node/sys.ts, chieste a Rust. */
export const cores = () => machine.cores;
export const randomId = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
export const thisMachine = (): CpuTarget => ({ platform: machine.platform, arch: machine.arch, flags: machine.flags === null ? null : new Set(machine.flags.split(' ')) });

// Chi chiede se un file c'è vuole la risposta subito: si tiene a mente l'ultima, e se era sbagliata si avvisa.
const known = new Map<string, boolean>();
let changed = () => {};
export const onFilesChanged = (f: () => void) => { changed = f; };
export function exists(path: string): boolean {
  const k = known.get(path);
  if (k !== undefined) return k;
  known.set(path, true); void recheck([path]);
  return true;
}
/** Di tutti i percorsi noti, o di quelli indicati. */
export async function recheck(paths = [...known.keys()]): Promise<void> {
  if (!paths.length) return;
  const now = await invoke<boolean[]>('exists', { paths });
  let diff = false;
  paths.forEach((p, i) => { if (known.get(p) !== now[i]) { known.set(p, now[i]); diff = true; } });
  if (diff) changed();
}

// I due file di testo si leggono all'avvio e poi si scrivono soltanto, uno alla volta e nell'ordine.
let turn: Promise<unknown> = Promise.resolve(), complain = (_: string) => {};
export const onWriteError = (f: (message: string) => void) => { complain = f; };
export const readText = (file: string) => machine.files[basename(file)] ?? null;
export function writeText(file: string, body: string) {
  const name = basename(file); machine.files[name] = body;
  turn = turn.then(() => invoke('write_text', { name, body })).catch(e => complain(`Impostazioni non salvate: ${e}`));
}
export function setAside(file: string) { machine.files[basename(file)] = null; turn = turn.then(() => invoke('set_aside')).catch(() => {}); }

/** Rust rifiuta con una stringa, il resto dell'app si aspetta un Error. */
export const call = <T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args).catch(e => { throw new Error(String(e)); });
export const mkdir = (path: string) => call<void>('make_dir', { path });
export const rename = (from: string, to: string) => call<void>('move_file', { from, to });
export const remove = (path: string) => call<void>('remove', { path });
export const getJson = (url: string) => call<{ status: number; json: unknown }>('get_json', { url });
