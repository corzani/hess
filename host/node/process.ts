import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { fromEngine, toEngine, type Dialect, type Talk } from '../../shared/games/dialect.ts';

const live = new Set<UciProcess>();
/** Chiude tutti i motori e aspetta che siano davvero usciti (al massimo ~1 s). */
export async function killAll() {
  for (const p of live) p.kill();
  for (let i = 0; i < 50 && live.size; i++) await new Promise(r => setTimeout(r, 20));
}

/** Un motore UCI vivo: avvio, opzioni, righe in uscita. Non sa nulla di analisi. */
export class UciProcess {
  readonly options = new Set<string>();
  dead = false;
  exitReason = '';
  private child: ChildProcessWithoutNullStreams;
  private listeners = new Set<(line: string) => void>();
  private exitListeners = new Set<() => void>();

  private dialect?: Dialect;
  private talk: Talk = {};
  /** dialect: come parla il motore, se non come l'app (vedi shared/games/dialect.ts) */
  constructor(path: string, args: string[], dialect?: Dialect) {
    this.dialect = dialect;
    this.child = spawn(path, args, { stdio: 'pipe', cwd: dirname(path), windowsHide: true });
    live.add(this);
    this.child.stdin.on('error', () => {});
    this.child.stderr.resume();
    const die = (why: string) => {
      if (this.dead) return;
      this.dead = true;
      this.exitReason = why;
      live.delete(this);
      for (const f of [...this.exitListeners]) f();
    };
    this.child.on('error', e => die(e.message));
    this.child.on('exit', (code, signal) => die(signal ? `terminato da ${signal}` : `uscito con codice ${code}`));
    createInterface({ input: this.child.stdout }).on('line', raw => {
      const l = fromEngine(this.dialect, raw, this.talk);
      if (l.startsWith('option name ')) this.options.add(l.slice(12).split(' type ')[0]);
      for (const f of [...this.listeners]) f(l);
    });
  }

  send(cmd: string) {
    const out = toEngine(this.dialect, cmd, this.talk);
    if (!this.dead && out) this.child.stdin.write(out + '\n');
  }
  onLine(f: (l: string) => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  onExit(f: () => void) { this.exitListeners.add(f); return () => { this.exitListeners.delete(f); }; }
  setOption(name: string, value: string | number) {
    if (this.options.has(name)) this.send(`setoption name ${name} value ${value}`);
  }

  /** Manda un comando e raccoglie le righe fino a quella che soddisfa `until`. */
  request(cmd: string, until: (l: string) => boolean, timeoutMs = 15000): Promise<string[]> {
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(new Error(this.exitReason));
      const lines: string[] = [];
      const done = (err?: Error) => { off(); offExit(); clearTimeout(timer); err ? reject(err) : resolve(lines); };
      const off = this.onLine(l => { lines.push(l); if (until(l)) done(); });
      const offExit = this.onExit(() => done(new Error(this.exitReason)));
      const timer = setTimeout(() => done(new Error(`nessuna risposta a "${cmd.split('\n')[0]}"`)), timeoutMs);
      this.send(cmd);
    });
  }

  async init() {
    await this.request('uci', l => l.trim() === 'uciok', 30_000);
    if (this.dialect?.variant) this.setOption('UCI_Variant', this.dialect.variant);
  }
  ready() { return this.request('isready', l => l.trim() === 'readyok', 180_000); }

  kill() {
    if (this.dead) return;
    this.send('quit');
    const c = this.child;
    setTimeout(() => { if (!this.dead) c.kill('SIGKILL'); }, 500).unref();
  }
}
