import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { Entry } from '../../core/registry.ts';

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const FAKE = fileURLToPath(new URL('./fake-uci.mjs', import.meta.url));
export const posix = process.platform !== 'win32';

const dirs: string[] = [];
export function tmp() { const d = mkdtempSync(join(tmpdir(), 'chess-test-')); dirs.push(d); return d; }
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

/** Voce di registro per il finto motore: lo si lancia con node, quindi funziona su ogni sistema. */
export const fake = (id: string, name = 'Stockfish 19', ...flags: string[]): Omit<Entry, 'slot'> =>
  ({ id, name, path: process.execPath, args: [FAKE, '--name', name, ...flags], stockfish: name.startsWith('Stockfish') || undefined });
/** Le reti Maia indicate, tutte sullo stesso finto lc0. I file delle reti vengono creati in `dir`. */
export const maias = (dir: string, elos: number[], ...flags: string[]): Omit<Entry, 'slot'>[] => elos.map(elo => {
  const file = join(dir, `maia-${elo}.pb.gz`); writeFileSync(file, '');
  return { ...fake(`net-maia-${elo}`, 'Lc0 v0.32.1', '--maia', ...flags), name: `Maia ${elo}`, source: 'lc0', net: `maia-${elo}`, nodes: 1, options: { WeightsFile: file } };
});
/** Lo stesso, come singolo file eseguibile (solo Linux e macOS). */
export const script = (name = 'Stockfish 19', ...flags: string[]) =>
  `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" --name "${name}" ${flags.map(f => `"${f}"`).join(' ')}\n`;
export function writeExe(file: string, text: string) { writeFileSync(file, text); chmodSync(file, 0o755); return file; }

export async function until<T>(f: () => T | undefined | null | false, what = 'condizione', ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`mai avvenuto: ${what}`);
    await new Promise(r => setTimeout(r, 10));
  }
}
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export const logOf = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []);
/** Processi del finto motore ancora vivi, fra quelli che hanno scritto in questo registro. */
export const alive = (file: string) => logOf(file).filter(l => l.startsWith('pid ')).map(l => Number(l.slice(4))).filter(pid => { try { process.kill(pid, 0); return true; } catch { return false; } });

export async function serve(files: Record<string, Buffer>) {
  const hits: string[] = [];
  const srv = createServer((q, s) => { hits.push(q.url!); const b = files[q.url!]; if (b) s.end(b); else s.writeHead(404).end(); }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, hits, close: () => { srv.closeAllConnections(); srv.close(); } };
}

/** Zip minimo senza compressione: permette anche nomi che un archiviatore normale rifiuterebbe. */
export function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), d = Buffer.from(text), crc = crc32(d);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(dir), e = Buffer.alloc(22), k = Object.keys(files).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(k, 8); e.writeUInt16LE(k, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, cd, e]);
}
