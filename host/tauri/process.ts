import { Channel, invoke } from '@tauri-apps/api/core';

import { dialectOptions, missingVariant, fromEngine, toEngine, type Dialect, type Talk } from '../../shared/games/dialect.ts';
import { fromRust } from './sys.ts';
import { t } from '../../shared/i18n.ts';
import { field } from '../../shared/fp.ts';

type Event = { lines: string[] } | { exit: string };

/** Same interface as host/node/process.ts, but Rust holds the process. */
export class UciProcess {
  readonly options = new Set<string>();
  dead = false;
  exitReason = '';
  private id: Promise<number | null>;
  private outbox = '';
  private flushing = false;
  private listeners = new Set<(line: string) => void>();
  private exitListeners = new Set<() => void>();

  private readonly dialect: Dialect | undefined;
  private talk: Talk = {};
  constructor(path: string, args: readonly string[], dialect?: Dialect) {
    this.dialect = dialect;
    const ch = new Channel<Event>();
    ch.onmessage = e => {
      if ('exit' in e) return this.die(fromRust(e.exit));
      for (const raw of e.lines) {
        const l = fromEngine(this.dialect, raw, this.talk);
        if (l.startsWith('option name ')) this.options.add(field(l.slice(12), 0, ' type '));
        for (const f of [...this.listeners]) f(l);
      }
    };
    this.id = invoke<number>('engine_start', { path, args, on: ch }).catch(e => { this.die(fromRust(String(e))); return null; });
  }
  private die(why: string) {
    if (this.dead) return;
    this.dead = true; this.exitReason = why;
    for (const f of [...this.exitListeners]) f();
  }

  /** Two invokes in flight may arrive in reverse order: one block is sent at a time. */
  send(cmd: string) {
    const out = toEngine(this.dialect, cmd, this.talk);
    if (this.dead || !out) return;
    this.outbox += out + '\n'; void this.flush();
  }
  private async flush() {
    if (this.flushing) return;
    this.flushing = true;
    const id = await this.id;
    while (this.outbox && id !== null && !this.dead) { const text = this.outbox; this.outbox = ''; await invoke('engine_write', { id, text }).catch(() => {}); }
    this.flushing = false;
  }
  onLine(f: (l: string) => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  onExit(f: () => void) { this.exitListeners.add(f); return () => { this.exitListeners.delete(f); }; }
  setOption(name: string, value: string | number) { if (this.options.has(name)) this.send(`setoption name ${name} value ${value}`); }

  request(cmd: string, until: (l: string) => boolean, timeoutMs = 15000): Promise<string[]> {
    return new Promise((ok, fail) => {
      if (this.dead) return fail(new Error(this.exitReason));
      const lines: string[] = [];
      const done = (err?: Error) => { off(); offExit(); clearTimeout(timer); if (err) fail(err); else ok(lines); };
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
  /** Rust sends "quit" and, if it is still alive after half a second, kills it. */
  kill() { void this.id.then(id => { if (id !== null && !this.dead) void invoke('engine_stop', { id }); }); }
}
