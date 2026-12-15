import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import * as tar from 'tar';
import yauzl from 'yauzl';
import { chooseExe } from '../../core/catalog.ts';

const STALL_MS = 30_000;

/** Scarica in streaming. Se è dato uno SHA-256 atteso, un file diverso non viene accettato. */
export async function download(url: string, dest: string, o: { sha256?: string; signal: AbortSignal; progress(done: number, total: number): void }): Promise<void> {
  const stall = new AbortController();
  let timer = setTimeout(() => stall.abort(), STALL_MS);
  try {
    const res = await fetch(url, { signal: AbortSignal.any([o.signal, stall.signal]), headers: { 'user-agent': 'chess-gui', 'accept-encoding': 'identity' } });
    if (!res.ok || !res.body) throw new Error(`il server ha risposto ${res.status}`);
    const total = Number(res.headers.get('content-length')) || 0;
    const hash = createHash('sha256');
    let done = 0;
    const meter = new Transform({ transform(c: Buffer, _e, cb) {
      clearTimeout(timer); timer = setTimeout(() => stall.abort(), STALL_MS);
      hash.update(c); done += c.length; o.progress(done, total); cb(null, c);
    } });
    await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), meter, createWriteStream(dest));
    if (total && done !== total) throw new Error('download incompleto');
    if (o.sha256 && hash.digest('hex') !== o.sha256.toLowerCase()) throw new Error('il file scaricato non corrisponde alla firma SHA-256 pubblicata: scartato');
  } catch (e) {
    if (stall.signal.aborted && !o.signal.aborted) throw new Error('la connessione si è fermata');
    throw e;
  } finally { clearTimeout(timer); }
}

function unzip(file: string, dir: string): Promise<void> {
  return new Promise((ok, ko) => yauzl.open(file, { lazyEntries: true }, (err, zip) => {
    if (err) return ko(err);
    zip.on('error', ko).on('end', ok).on('entry', (e: yauzl.Entry) => {
      const out = resolve(dir, e.fileName); // yauzl rifiuta già ".." e percorsi assoluti
      if (!out.startsWith(resolve(dir) + sep)) return ko(new Error('archivio non valido'));
      if (e.fileName.endsWith('/')) { mkdir(out, { recursive: true }).then(() => zip.readEntry(), ko); return; }
      zip.openReadStream(e, (er, rs) => {
        if (er) return ko(er);
        mkdir(resolve(out, '..'), { recursive: true }).then(() => pipeline(rs, createWriteStream(out))).then(() => zip.readEntry(), ko);
      });
    });
    zip.readEntry();
  }));
}

/** 7-Zip in WebAssembly, tutto in memoria: sul disco finiscono solo file normali dentro la cartella. */
async function un7z(file: string, dir: string): Promise<void> {
  const req = createRequire(import.meta.url);
  const SevenZip = (await import('7z-wasm')).default;
  // Emscripten scrive il codice d'uscita di 7-Zip in quello di Node: lo si prende e si rimette com'era.
  let code = 0;
  const z = await SevenZip({
    wasmBinary: (await readFile(req.resolve('7z-wasm/7zz.wasm'))).buffer as ArrayBuffer,
    print: () => {}, printErr: () => {}, quit: c => { code = c; throw new Error('fine'); },
  });
  z.FS.writeFile('/a.7z', await readFile(file));
  z.FS.mkdir('/out');
  const before = process.exitCode;
  try { z.callMain(['x', '-y', '-snl-', '-o/out', '/a.7z']); } catch { /* da quit */ } finally { process.exitCode = before; }
  const files: [string, Uint8Array][] = [];
  const walk = (at: string, rel: string) => {
    for (const n of z.FS.readdir(at) as string[]) {
      if (n === '.' || n === '..') continue;
      const p = `${at}/${n}`, mode = z.FS.lstat(p).mode;
      if (z.FS.isDir(mode)) walk(p, `${rel}${n}/`);
      else if (z.FS.isFile(mode)) files.push([rel + n, z.FS.readFile(p)]);
    }
  };
  walk('/out', '');
  if (code || !files.length) throw new Error('archivio non valido');
  for (const [rel, data] of files) {
    const out = resolve(dir, rel);
    if (!out.startsWith(resolve(dir) + sep)) throw new Error('archivio non valido');
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, data);
  }
}

/** Estrae (o copia, se è già un eseguibile) e restituisce il percorso dell'eseguibile. */
export async function unpack(file: string, assetName: string, dir: string, exe: RegExp, windows: boolean): Promise<string> {
  await mkdir(dir, { recursive: true });
  if (assetName.endsWith('.zip')) await unzip(file, dir);
  else if (assetName.endsWith('.7z')) await un7z(file, dir);
  else if (assetName.endsWith('.tar.gz')) await tar.x({ file, cwd: dir, filter: (_p, e) => !('type' in e) || e.type === 'File' || e.type === 'Directory' });
  else await copyFile(file, join(dir, assetName));
  const all = (await readdir(dir, { recursive: true, withFileTypes: true })).filter(e => e.isFile());
  const hit = chooseExe(all.map(e => join(e.parentPath, e.name)), exe, windows);
  if (!windows) await chmod(hit, 0o755);
  return hit;
}

/** Una rete lc0 è un protobuf compresso con un numero magico: si controllano entrambi fino in fondo (CRC incluso). */
export async function checkNet(file: string): Promise<void> {
  let head = Buffer.alloc(0);
  try {
    await pipeline(createReadStream(file), createGunzip(), new Writable({ write(c: Buffer, _e, cb) { if (head.length < 5) head = Buffer.concat([head, c]).subarray(0, 5); cb(); } }));
  } catch { throw new Error('il file della rete è danneggiato'); }
  if (!head.equals(Buffer.from([0x0d, 0xc0, 0x01, 0x00, 0x00]))) throw new Error('il file scaricato non è una rete Leela');
}
