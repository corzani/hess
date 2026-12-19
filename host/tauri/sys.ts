import { invoke } from '@tauri-apps/api/core';
import type { CpuTarget } from '../../core/catalog.ts';
import { machine } from './machine.ts';
import { basename } from './path.ts';
import { t, type Key } from '../../shared/i18n.ts';

/** The same functions as host/node/sys.ts, asked of Rust. */
export const cores = () => machine.cores;
export const randomId = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
export const thisMachine = (): CpuTarget => ({ platform: machine.platform, arch: machine.arch, flags: machine.flags === null ? null : new Set(machine.flags.split(' ')) });

// Whoever asks whether a file exists wants the answer now: the last one is remembered, and if it was wrong a change is announced.
const known = new Map<string, boolean>();
let changed = () => {};
export const onFilesChanged = (f: () => void) => { changed = f; };
export function exists(path: string): boolean {
  const k = known.get(path);
  if (k !== undefined) return k;
  known.set(path, true); void recheck([path]);
  return true;
}
/** Of every known path, or of the given ones. */
export async function recheck(paths = [...known.keys()]): Promise<void> {
  if (!paths.length) return;
  const now = await invoke<boolean[]>('exists', { paths });
  let diff = false;
  paths.forEach((p, i) => { const v = now[i] ?? false; if (known.get(p) !== v) { known.set(p, v); diff = true; } });
  if (diff) changed();
}

// The two text files are read at startup and afterwards only written, one at a time and in order.
let turn: Promise<unknown> = Promise.resolve(), complain = (_: string) => {};
export const onWriteError = (f: (message: string) => void) => { complain = f; };
export const readText = (file: string) => machine.files[basename(file)] ?? null;
export function writeText(file: string, body: string) {
  const name = basename(file); machine.files[name] = body;
  turn = turn.then(() => invoke('write_text', { name, body })).catch(e => complain(t('SETTINGS_NOT_SAVED_ERROR', { error: fromRust(String(e)) })));
}
/** The page's preferences and games (see src/lib/store.ts), in the same queue: done when written. */
export function writePage(all: Record<string, string>): Promise<void> {
  const mine = turn.then(() => invoke('write_text', { name: 'page.json', body: JSON.stringify(all) }));
  turn = mine.catch(e => complain(t('SETTINGS_NOT_SAVED_ERROR', { error: fromRust(String(e)) })));
  return turn.then(() => {});
}
/** Done when everything handed over so far is written. */
export const allWritten = () => turn.then(() => {});
export function setAside(file: string) { machine.files[basename(file)] = null; turn = turn.then(() => invoke('set_aside')).catch(() => {}); }

/** Rust's messages are in English; here they get their code, so they show in the user's language. */
const RUST: Partial<Record<string, Key>> = {
  'engine not listed': 'ENGINE_NOT_LISTED', 'shutting down': 'SHUTTING_DOWN', 'engine closed': 'ENGINE_CLOSED', 'killed': 'KILLED',
  'invalid name': 'INVALID_NAME', 'invalid archive': 'INVALID_ARCHIVE', 'address not allowed': 'ADDRESS_NOT_ALLOWED', 'path not allowed': 'PATH_NOT_ALLOWED',
  'cancelled': 'CANCELLED', 'incomplete download': 'INCOMPLETE_DOWNLOAD', 'the connection stalled': 'CONNECTION_STALLED',
  'the net file is damaged': 'NET_FILE_IS_DAMAGED', 'the downloaded file is not a Leela net': 'DOWNLOADED_FILE_IS_NOT_LEELA',
  'the downloaded file does not match the published SHA-256: discarded': 'DOWNLOADED_FILE_DOES_NOT_MATCH',
};
const RUST_WITH: [RegExp, Key][] = [
  [/^path not allowed: (.*)$/s, 'PATH_NOT_ALLOWED_X'], [/^program not allowed: (.*)$/s, 'PROGRAM_NOT_ALLOWED_X'], [/^file not allowed: (.*)$/s, 'FILE_NOT_ALLOWED_X'],
  [/^exited with code (-?\d+)$/, 'EXITED_WITH_CODE_CODE'], [/^the server answered (\d+)$/, 'SERVER_ANSWERED_STATUS'],
];
export function fromRust(message: string): string {
  const plain = RUST[message];
  if (plain) return t(plain);
  for (const [re, key] of RUST_WITH) { const x = re.exec(message)?.[1]; if (x !== undefined) return t(key, { x, code: x, status: x }); }
  return message;
}
/** Rust rejects with a string, the rest of the app expects an Error. */
export const call = <T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args).catch(e => { throw new Error(fromRust(String(e))); });
export const mkdir = (path: string) => call<void>('make_dir', { path });
export const rename = (from: string, to: string) => call<void>('move_file', { from, to });
export const remove = (path: string) => call<void>('remove', { path });
export const getJson = (url: string) => call<{ status: number; json: unknown }>('get_json', { url });
