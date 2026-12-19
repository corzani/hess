import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname } from 'node:path';
import type { CpuTarget } from '../../core/catalog.ts';

/**
 * Everything registry and manager ask of the computer, besides downloading (download.ts) and starting engines (process.ts).
 * This is the Node version; the Tauri one, with the same functions, is in host/tauri/sys.ts.
 */
export const cores = () => availableParallelism();
export const exists = (path: string) => existsSync(path);
export const randomId = (bytes: number) => randomBytes(bytes).toString('hex');

export const readText = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : null);
/** Either all the new text or all the old one: never half a file. */
export function writeText(file: string, text: string) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file + '.tmp', text); renameSync(file + '.tmp', file); }
export const setAside = (file: string) => renameSync(file, file + '.broken');

export const mkdir = async (dir: string) => { await fs.mkdir(dir, { recursive: true }); };
export const rename = (from: string, to: string) => fs.rename(from, to);
export const remove = (path: string) => fs.rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });

/** json is null if the answer is not good; throws if the server cannot be reached. */
export async function getJson(url: string): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, { headers: { 'user-agent': 'chess-gui', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
  return { status: res.status, json: res.ok ? await res.json() : null };
}

export function thisMachine(): CpuTarget {
  let flags: Set<string> | null = null;
  if (process.platform === 'linux' && process.arch === 'x64') {
    try { flags = new Set(/^flags\s*:\s*(.*)$/m.exec(readFileSync('/proc/cpuinfo', 'utf8'))?.[1]?.split(' ')); } catch { /* unknown CPU: try and test */ }
  }
  return { platform: process.platform, arch: process.arch, flags };
}
