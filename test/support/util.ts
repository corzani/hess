import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { EngineEntry, Entry, NewEntry } from '../../core/registry.ts';
import type { ManagerTask } from '../../shared/types.ts';

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const FAKE = fileURLToPath(new URL('./fake-uci.mjs', import.meta.url));
export const FAKE_HUB = fileURLToPath(new URL('./fake-hub.mjs', import.meta.url));
export const posix = process.platform !== 'win32';

const dirs: string[] = [];
export function tmp() { const d = mkdtempSync(join(tmpdir(), 'chess-test-')); dirs.push(d); return d; }
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

/** Registry entry for the fake engine: it is started with node, so it works on every system. */
export const fake = (id: string, name = 'Stockfish 19', ...flags: string[]): Omit<EngineEntry, 'slot'> =>
  ({ id, name, path: process.execPath, args: [FAKE, '--name', name, ...flags], ...(name.startsWith('Stockfish') ? { stockfish: true } : {}) });
/** Fake xiangqi engine: like Pikafish (ranks from 0) or like Fairy-Stockfish (UCI_Variant). */
export const xfake = (id: string, kind: 'pikafish' | 'fairy', ...flags: string[]): Omit<EngineEntry, 'slot'> => kind === 'pikafish'
  ? { ...fake(id, 'Pikafish 2026', '--ranks0', ...flags), game: 'xiangqi', dialect: { ranksFromZero: true } }
  : { ...fake(id, 'Fairy-Stockfish 14', '--variants', ...flags), source: 'fairy', game: 'xiangqi', dialect: { variant: 'xiangqi' } };
/** Fake international draughts engine that talks Hub, like Scan (started with the "hub" argument). */
export const dfake = (id: string, ...flags: string[]): Omit<EngineEntry, 'slot'> =>
  ({ id, name: 'Scan 3.0', path: process.execPath, args: [FAKE_HUB, 'hub', '--name', 'Scan', ...flags], game: 'draughts', dialect: { hub: true } });
/** Executable of the fake Scan, to add it «from file»: the arguments are passed to the engine. */
export const hubScript = (...flags: string[]) => `#!/bin/sh\nexec "${process.execPath}" "${FAKE_HUB}" ${flags.map(f => `"${f}"`).join(' ')} "$@"\n`;
/** Fake shogi engine: like YaneuraOu (USI) or like Fairy-Stockfish (UCI with UCI_Variant). */
export const sfake = (id: string, kind: 'usi' | 'fairy', ...flags: string[]): Omit<EngineEntry, 'slot'> => kind === 'usi'
  ? { ...fake(id, 'YaneuraOu 9', '--usi', ...flags), game: 'shogi', dialect: { usi: true } }
  : { ...fake(id, 'Fairy-Stockfish 14', '--variants', ...flags), source: 'fairy-shogi', game: 'shogi', dialect: { variant: 'shogi' } };
/** The given Maia nets, all on the same fake lc0. The net files are created in `dir`. */
export const maias = (dir: string, elos: number[], ...flags: string[]): NewEntry[] => elos.map(elo => {
  const file = join(dir, `maia-${elo}.pb.gz`); writeFileSync(file, '');
  return { ...fake(`net-maia-${elo}`, 'Lc0 v0.32.1', '--maia', ...flags), name: `Maia ${elo}`, source: 'lc0', net: `maia-${elo}`, nodes: 1, options: { WeightsFile: file } };
});
/** The same, as a single executable file (Linux and macOS only). */
export const script = (name = 'Stockfish 19', ...flags: string[]) =>
  `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" --name "${name}" --dir "$(dirname "$0")" ${flags.map(f => `"${f}"`).join(' ')}\n`;
export function writeExe(file: string, text: string) { writeFileSync(file, text); chmodSync(file, 0o755); return file; }

/** Waits until f gives a truthy value (a promise too: its result is awaited). */
export async function until<T>(f: () => T | undefined | null | false | Promise<T | undefined | null | false>, what = 'condizione', ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() > end) throw new Error(`mai avvenuto: ${what}`);
    await new Promise(r => setTimeout(r, 10));
  }
}
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export const logOf = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []);
/** Processes of the fake engine still alive, among those that wrote to this log. */
export const alive = (file: string) => logOf(file).filter(l => l.startsWith('pid ')).map(l => Number(l.slice(4))).filter(pid => { try { process.kill(pid, 0); return true; } catch { return false; } });

export async function serve(files: Record<string, Buffer>) {
  const hits: string[] = [];
  const srv = createServer((q, s) => { hits.push(q.url!); const b = files[q.url!]; if (b) s.end(b); else s.writeHead(404).end(); }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const close = () => { srv.closeAllConnections(); srv.close(); };
  after(close); // also when a test fails before closing it: otherwise the test file never ends
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, hits, close };
}

/** Minimal zip without compression: it also allows names a normal archiver would refuse. */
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
/** A 7z archive with the given files, made with the same WebAssembly 7-Zip that opens them in the server. */
export async function make7z(files: Record<string, string | Buffer>, mode = 0o755): Promise<Buffer> {
  const req = createRequire(import.meta.url), SevenZip = (await import('7z-wasm')).default;
  const z = await SevenZip({ wasmBinary: readFileSync(req.resolve('7z-wasm/7zz.wasm')).buffer as ArrayBuffer, print: () => {}, printErr: () => {}, quit: () => { throw new Error('fine'); } });
  z.FS.mkdir('/in'); z.FS.chdir('/in');
  for (const [name, body] of Object.entries(files)) {
    name.split('/').slice(0, -1).reduce((at, d) => { const p = `${at}/${d}`; try { z.FS.mkdir(p); } catch { /* already there */ } return p; }, '/in');
    z.FS.writeFile(`/in/${name}`, body); z.FS.chmod(`/in/${name}`, mode);
  }
  const before = process.exitCode;
  try { z.callMain(['a', '-t7z', '/a.7z', ...Object.keys(files)]); } catch { /* from quit */ } finally { process.exitCode = before; }
  return Buffer.from(z.FS.readFile('/a.7z'));
}
/** The message of a failed manager job (the first one, or the one with that id); '' if none failed. */
export const failure = (tasks: ManagerTask[], id?: string) => {
  const x = tasks.find(j => id === undefined || j.id === id);
  return x?.state === 'failed' ? x.error : '';
};
