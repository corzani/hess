import { Tracker, parseInfo } from '../shared/uci.ts';
import type { EngineStatus, Snapshot } from '../shared/types.ts';
import { UciProcess } from '#host/process.ts';
import type { Dialect } from '../shared/games/dialect.ts';

export interface Job {
  id: number; fen: string; moves: string[]; black: boolean;
  multipv: number; movetime: number | null; threads: number; hash: number; nodes?: number;
}
export interface Events {
  snap(job: number, s: Snapshot): void;
  status(job: number, s: EngineStatus, detail?: string): void;
}

const FLUSH_MS = 80;

/** Interruptible analysis: only the last requested job ever counts. */
export class AnalysisEngine {
  caps = { multipv: false, wdl: false };
  private proc: UciProcess | null = null;
  private next: Job | null = null;
  private searching = false;
  private looping = false;
  private path: string;
  private readonly args: readonly string[];
  private ev: Events;
  private applied = '';
  private token = 0;
  private disposed = false;
  private stopTimer: NodeJS.Timeout | null = null;

  private options: Record<string, string>;

  private readonly dialect: Dialect | undefined;
  constructor(path: string, args: readonly string[], options: Record<string, string>, ev: Events, dialect?: Dialect) { this.path = path; this.args = args; this.options = options; this.ev = ev; this.dialect = dialect; }

  analyse(job: Job) {
    this.next = job;
    this.token++;
    this.interrupt();
    if (!this.looping) void this.loop();
  }
  stop() { this.next = null; this.token++; this.interrupt(); }
  dispose() { this.disposed = true; this.next = null; this.token++; this.proc?.kill(); this.proc = null; }
  /** Reckless ignores a stop that arrives right after go: keep insisting until it answers. */
  private interrupt() {
    if (!this.searching || this.stopTimer) return;
    this.proc?.send('stop');
    this.stopTimer = setInterval(() => this.proc?.send('stop'), 50);
  }

  private async loop() {
    this.looping = true;
    while (this.next) {
      const job = this.next;
      this.next = null;
      try { await this.run(job); }
      catch (e) {
        this.proc?.kill();
        this.proc = null;
        if (!this.disposed) this.ev.status(job.id, 'crashed', (e as Error).message);
      }
    }
    this.looping = false;
  }

  private async run(job: Job) {
    const token = this.token;
    if (!this.proc || this.proc.dead) {
      this.ev.status(job.id, 'starting');
      const fresh = this.proc = new UciProcess(this.path, this.args, this.dialect);
      this.applied = '';
      await fresh.init();
      if (this.disposed) return;
      for (const [k, v] of Object.entries(this.options)) fresh.setOption(k, v);
      this.caps = { multipv: fresh.options.has('MultiPV'), wdl: fresh.options.has('UCI_ShowWDL') };
    }
    const p = this.proc;
    const key = `${job.threads}/${job.hash}/${job.multipv}`;
    if (key !== this.applied) {
      p.setOption('Threads', job.threads);
      p.setOption('Hash', job.hash);
      p.setOption('MultiPV', job.multipv);
      p.setOption('UCI_ShowWDL', 'true');
      this.applied = key;
    }
    await p.ready();
    if (token !== this.token) return; // superseded or stopped while the engine was getting ready

    const tr = new Tracker(job.black);
    let timer: NodeJS.Timeout | null = null;
    const flush = () => { timer = null; this.ev.snap(job.id, tr.snapshot()); };
    const off = p.onLine(l => {
      const i = parseInfo(l);
      if (i && tr.feed(i)) timer ??= setTimeout(flush, FLUSH_MS);
    });
    this.searching = true;
    this.ev.status(job.id, 'searching');
    try {
      // With fixed nodes (Maia) the previous search tree would skew the choice: start from scratch.
      if (job.nodes) p.send('ucinewgame');
      p.send(`position fen ${job.fen}${job.moves.length ? ' moves ' + job.moves.join(' ') : ''}`);
      const limit = job.nodes ? `nodes ${job.nodes}` : job.movetime === null ? 'infinite' : `movetime ${job.movetime}`;
      const out = await p.request(`go ${limit}`, l => l.startsWith('bestmove'), 2 ** 31 - 1);
      tr.finish(out.at(-1)!.split(/\s+/)[1]);
      if (timer) clearTimeout(timer);
      flush();
      this.ev.status(job.id, 'done');
    } finally {
      this.searching = false;
      if (this.stopTimer) clearInterval(this.stopTimer);
      this.stopTimer = null;
      if (timer) clearTimeout(timer);
      off();
    }
  }
}
