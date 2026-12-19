import { Channel } from '@tauri-apps/api/core';
import { chooseExe } from '../../core/catalog.ts';
import { join } from './path.ts';
import { call } from './sys.ts';

/** Like host/node/download.ts, but Rust downloads, verifies and extracts. */
let next = 0;
export async function download(url: string, dest: string, o: { sha256?: string; signal: AbortSignal; progress(done: number, total: number): void }): Promise<void> {
  o.signal.throwIfAborted();
  const id = ++next, on = new Channel<{ done: number; total: number }>(), stop = () => void call('cancel_download', { id });
  on.onmessage = p => o.progress(p.done, p.total);
  o.signal.addEventListener('abort', stop);
  try { await call('download', { id, url, dest, sha256: o.sha256 ?? null, on }); }
  finally { o.signal.removeEventListener('abort', stop); }
}
export async function unpack(file: string, assetName: string, dir: string, exe: RegExp, windows: boolean): Promise<string> {
  const all = await call<string[]>('unpack', { file, name: assetName, dir });
  const hit = join(dir, chooseExe(all, exe, windows));
  await call('make_executable', { path: hit });
  return hit;
}
export const checkNet = (file: string) => call<void>('check_net', { file });
