import { t } from '../../shared/i18n.ts';
import { field } from '../../shared/fp.ts';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { dialectOptions, missingVariant, fromEngine, toEngine, type Dialect, type Talk } from '../../shared/games/dialect.ts';

const live = new Set<UciProcess>();
/** Closes every engine and waits until they have really exited (at most ~1 s). */
export async function killAll() {
  for (const p of live) p.kill();
  for (let i = 0; i < 50 && live.size; i++) await new Promise(r => setTimeout(r, 20));
}

/** A live UCI engine: start, options, output lines. It knows nothing about analysis. */
export class UciProcess {
  readonly options = new Set<string>();
  dead = false;
  exitReason = '';
  private child: ChildProcessWithoutNullStreams;
  private listeners = new Set<(line: string) => void>();
  private exitListeners = new Set<() => void>();

  private readonly dialect: Dialect | undefined;
  private talk: Talk = {};
  /** dialect: how the engine talks, when not like the app (see shared/games/dialect.ts) */
  constructor(path: string, args: readonly string[], dialect?: Dialect) {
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
    this.child.on('exit', (code, signal) => die(signal ? t('KILLED_BY_SIGNAL', { signal }) : t('EXITED_WITH_CODE_CODE', { code: String(code) })));
    createInterface({ input: this.child.stdout }).on('line', raw => {
      const l = fromEngine(this.dialect, raw, this.talk);
      if (l.startsWith('option name ')) this.options.add(field(l.slice(12), 0, ' type '));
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

  /** Sends a command and collects lines up to the one satisfying `until`. */
  request(cmd: string, until: (l: string) => boolean, timeoutMs = 15000): Promise<string[]> {
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(new Error(this.exitReason));
      const lines: string[] = [];
      const done = (err?: Error) => { off(); offExit(); clearTimeout(timer); err ? reject(err) : resolve(lines); };
      const off = this.onLine(l => { lines.push(l); if (until(l)) done(); });
      const offExit = this.onExit(() => done(new Error(this.exitReason)));
      const timer = setTimeout(() => done(new Error(t('NO_ANSWER_TO_CMD', { cmd: field(cmd, 0, '\n') }))), timeoutMs);
      this.send(cmd);
    });
  }

  async init() {
    const hello = await this.request('uci', l => l.trim() === 'uciok', 30_000);
    const missing = missingVariant(this.dialect, hello);
    if (missing) throw new Error(t('ENGINE_LACKS_VARIANT', { variant: missing }));
    for (const [k, v] of dialectOptions(this.dialect)) this.setOption(k, v);
  }
  ready() { return this.request('isready', l => l.trim() === 'readyok', 180_000); }

  kill() {
    if (this.dead) return;
    this.send('quit');
    const c = this.child;
    setTimeout(() => { if (!this.dead) c.kill('SIGKILL'); }, 500).unref();
  }
}
