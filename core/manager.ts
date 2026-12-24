import { EventEmitter } from 'node:events';
import { basename, dirname, join } from 'node:path';
import type { ClientMsg, ManagerState, ManagerTask, OptionDef, TaskPhase } from '../shared/types.ts';
import { parseOption } from '../shared/uci.ts';
import TESTED from './tested.json' with { type: 'json' };
import { staticEval } from './auxengine.ts';
import { dialectOptions, type Dialect } from '../shared/games/dialect.ts';
import type { GameId } from '../shared/games/types.ts';
import { rulesReady } from './games.ts';
import { ENGINES, NETS, netName, parseReleases, siblings, cleanVersion, compareVersions, exeOf, pickAssets, platformKey, type Build, type CatalogEngine, type CatalogNet, type CpuTarget, type Release } from './catalog.ts';
import { checkNet, download, unpack } from '#host/download.ts';
import { UciProcess } from '#host/process.ts';
import type { Entry, Registry } from './registry.ts';
import { LC0_ID, adopted, configured, removed, reset, reusable, shared, stale, tbFileDone, tbFrom, tbRemoved, tbSetDone, undeclined, unusedHome, withSettings, type Change } from './changes.ts';
import { TABLES, TB_BASE, TB_SETS, tbDir, tbMen, tbOptions, tbUrl, type TbSet, type TbTables } from './tablebase.ts';
import { at, defined, must } from '../shared/fp.ts';
import { cores, exists, getJson, mkdir, randomId, readText, remove, rename, thisMachine, writeText } from '#host/sys.ts';
import { t, tx } from '../shared/i18n.ts';

/** Test: the engine must introduce itself and really search, in its own game. With the wrong CPU it dies here, not in the user's hands. */
async function probe(path: string, args: readonly string[], o: { options?: Record<string, string>; search: boolean; game?: GameId | undefined; dialect?: Dialect | undefined; helloMs?: number }): Promise<{ name: string; options: Set<string>; defs: OptionDef[]; noEval: boolean }> {
  const p = new UciProcess(path, args, o.dialect);
  try {
    const hello = await p.request('uci', l => l.trim() === 'uciok', o.helloMs ?? 30_000);
    const name = hello.find(l => l.startsWith('id name '))?.slice(8).trim() ?? basename(path);
    for (const [k, v] of dialectOptions(o.dialect)) p.setOption(k, v);
    for (const [k, v] of Object.entries(o.options ?? {})) p.setOption(k, v);
    if (o.search) {
      await p.request('isready', l => l.trim() === 'readyok', 180_000);
      const r = await rulesReady(o.game ?? 'chess');
      const out = await p.request(`position fen ${r.start}\ngo nodes 50`, l => l.startsWith('bestmove'), 120_000);
      const move = out.at(-1)?.split(/\s+/)[1] ?? '';
      if (!r.play(r.start, move)) throw new Error(t('IT_DID_NOT_PROPOSE_VALID'));
    }
    let noEval = false;
    // The rest of the app relies on UCI; "eval" does not. If it changes, «Piece values» only loses the square comparison.
    if (o.search && /^Stockfish\b/.test(name)) noEval = await staticEval(p, START).then(v => v === null, () => true);
    return { noEval, name, options: new Set(p.options), defs: hello.flatMap(l => parseOption(l) ?? []) };
  } finally { p.kill(); }
}

// GitHub allows 60 requests an hour per IP address: the list of versions is kept on disk.
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CACHE_MS = 6 * 60 * 60_000;

/** What a running job can do: say where it is, and see whether it was cancelled. */
interface Job {
  readonly signal: AbortSignal;
  step(phase: TaskPhase, total?: number, done?: number): void;
  /** progress of the current step; a missing or zero total keeps the one known */
  progress(done: number, total?: number): void;
  label(text: string): void;
}
type Task = ManagerTask & { abort?: AbortController };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Installs, updates and removes engines and nets. One per process; emits "state".
 *  The decisions are pure functions (changes.ts); here are the downloads, tests and files around them. */
export class Manager extends EventEmitter {
  canPick = false;
  cage: ManagerState['cage'] = null;
  private readonly reg: Registry;
  private readonly target: CpuTarget;
  private readonly tasks = new Map<string, Task>();
  /** the engines being updated by themselves at startup (updateOurs): the page shows them before anything else */
  private readonly startup = new Set<string>();
  private releases = new Map<string, { at: number; list: Release[] }>();
  /** declared options, per executable: they change only if the file changes */
  private readonly defs = new Map<string, { list: OptionDef[]; error?: string }>();
  private readonly cacheFile: string;
  private lc0Turn: Promise<void> = Promise.resolve();
  private checking = false;
  private offline = '';
  private lastEmit = 0;
  private timer: NodeJS.Timeout | null = null;

  private readonly tested: Record<string, Release[]>;
  private readonly tb: { tables: TbTables; base: string };

  constructor(reg: Registry, target = thisMachine(), tested: Record<string, Release[]> = TESTED, tb = { tables: TABLES, base: TB_BASE }) {
    super();
    this.setMaxListeners(0);
    this.reg = reg; this.target = target; this.tested = tested; this.tb = tb;
    this.cacheFile = join(reg.dir, 'releases.json');
    this.releases = readCache(readText(this.cacheFile));
    reg.on('change', () => this.changed());
    this.apply(shared(reg.data, reg));
  }

  private changed() { this.emit('state'); this.lastEmit = Date.now(); }
  private soon() { // progress: at most five times a second
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.changed(); }, Math.max(0, 200 - (Date.now() - this.lastEmit)));
  }

  /** A decided change: the list saved and told, then the files it no longer needs deleted. */
  private apply(ch: Change) {
    if (ch.data !== this.reg.data) this.reg.update(() => ch.data);
    for (const p of ch.trash) void this.trash(p);
  }
  /** Deletes only what the app itself installed and no entry uses any more, after giving the processes time to close. */
  private async trash(path: string) {
    if (!unusedHome(this.reg.data, this.reg.dir, path)) return;
    await sleep(1200);
    const home = unusedHome(this.reg.data, this.reg.dir, path);
    if (home) await remove(join(this.reg.dir, home)).catch(() => {});
  }

  state(): ManagerState {
    const { engines, lc0, threads, hash } = this.reg.data;
    return {
      engines: ENGINES.map(c => {
        const e = engines.find(x => x.id === c.id);
        const mine = c.nets ? lc0 && { ...lc0, noEval: false, managed: this.reg.owns(lc0.path), ok: exists(this.reg.abs(lc0.path)) }
          : e && { noEval: !!e.noEval, version: e.version, build: e.build, managed: this.reg.owns(e.path), ok: this.reg.available(e) };
        const builds = c.builds.filter(b => b.assets[platformKey(this.target)]).map(b => {
          const { tested: p, newer: n } = this.choices(c, b);
          const mb = (x: typeof p) => x && (at(x.assets, 0).size + x.beside.reduce((s, a) => s + a.size, 0)) / 1e6;
          return { id: b.id, label: b.label && t(b.label), ...defined({ version: p && cleanVersion(p.tag), mb: mb(p), newer: n && cleanVersion(n.tag), newerMb: mb(n) }) };
        });
        const good = (builds.find(b => b.id === mine?.build) ?? builds[0])?.version;
        const d = mine?.version && good ? Math.sign(compareVersions(mine.version, good)) : null;
        return {
          id: c.id, name: c.name, about: t(c.about), license: c.license, home: `https://github.com/${c.repo}`, nets: !!c.nets, builds, game: c.game ?? 'chess',
          ...(builds.length ? {} : { blocked: t(c.unsupported?.[this.target.platform] ?? 'NO_VERSION_RELEASED_FOR_THIS') }),
          ...(mine ? { installed: { managed: mine.managed, ok: mine.ok, noEval: mine.noEval, ...defined({ version: mine.version, build: mine.build }), vs: d === null ? 'unknown' as const : d < 0 ? 'older' as const : d > 0 ? 'newer' as const : 'tested' as const } } : {}),
        };
      }),
      nets: NETS.map(n => ({ id: n.id, name: tx(n.name), group: n.group, about: t(n.about, n.elo ? { elo: n.elo } : undefined), mb: n.mb, recommended: !!n.recommended, installed: engines.some(e => e.net === n.id) })),
      entries: engines.map(e => {
        const d = this.defs.get(e.path);
        return {
          id: e.id, name: netName(e) ?? e.name, path: this.reg.abs(e.path), ok: this.reg.available(e), game: e.game ?? 'chess',
          ...(e.net ? { parent: LC0_ID, net: e.net } : {}),
          custom: !e.source && !ENGINES.some(c => c.id === e.id), threads: e.threads ?? null, hash: e.hash ?? null, fixedNodes: !!e.nodes,
          ...defined({ options: d?.list.map(o => ({ ...o, value: e.options?.[o.name] ?? o.def })), optionsError: d?.error }),
        };
      }),
      tablebase: {
        dir: tbDir(this.reg), men: tbMen(this.reg),
        sets: TB_SETS.map(x => {
          const files = this.tb.tables[x.id], tb = this.reg.data.tablebase;
          return { id: x.id, name: t(x.name), about: t(x.about), men: x.men, files: files.length, bytes: files.reduce((a, f) => a + f[1], 0),
            installed: !!tb?.sets.includes(x.id), partial: tbFrom(this.reg.data, x.id) };
        }),
      },
      tasks: [...this.tasks.values()].map(({ abort: _a, ...job }) => job),
      threads, hash, cores: cores(), checking: this.checking, offline: this.offline, canPick: this.canPick, dir: this.reg.dir, cage: this.cage,
    };
  }

  /** The tested version is written in the app; the newer one, if any, comes from GitHub. */
  private choices(c: CatalogEngine, b: Build) {
    const tested = pickAssets(b, this.tested[c.same ?? c.id] ?? [], this.target);
    const last = pickAssets(b, this.releases.get(c.repo)?.list ?? [], this.target);
    const newer = last && (!tested || compareVersions(cleanVersion(last.tag), cleanVersion(tested.tag)) > 0) ? last : null;
    return { tested: tested ?? undefined, newer: newer ?? undefined };
  }

  /** Asks GitHub whether there are newer versions. Happens only when the manager opens, and may fail harmlessly. */
  async refresh() {
    if (this.checking) return;
    this.checking = true; this.offline = ''; this.changed();
    const wanted = ENGINES.filter(c => c.builds.some(b => b.assets[platformKey(this.target)]));
    const r = await Promise.allSettled(wanted.map(c => this.releasesOf(c)));
    const bad = r.find(x => x.status === 'rejected');
    this.checking = false;
    this.offline = bad ? String((bad.reason as Error).message) : '';
    this.changed();
  }
  private async releasesOf(c: CatalogEngine): Promise<Release[]> {
    const hit = this.releases.get(c.repo);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.list;
    let res: { status: number; json: unknown };
    try { res = await getJson(`https://api.github.com/repos/${c.repo}/releases?per_page=10`); }
    catch { throw new Error(t('GITHUB_CANNOT_BE_REACHED_CHECK')); }
    if (res.status === 403 || res.status === 429) throw new Error(t('GITHUB_HAS_TEMPORARILY_LIMITED_REQUESTS'));
    if (!res.json) throw new Error(t('GITHUB_ANSWERED_STATUS', { status: res.status }));
    const list = parseReleases(res.json);
    this.releases.set(c.repo, { at: Date.now(), list });
    try { writeText(this.cacheFile, JSON.stringify([...this.releases])); } catch { /* it is only a cache */ }
    return list;
  }

  private setTask(id: string, f: (t: Task) => Task) {
    const old = this.tasks.get(id);
    if (old) this.tasks.set(id, f(old));
  }
  /** Runs a job under an id: one at a time per id (a second click does nothing), with progress and cancelling. */
  private async task(id: string, label: string, f: (job: Job) => Promise<void>) {
    if (this.tasks.get(id)?.state === 'running') return;
    const abort = new AbortController();
    this.tasks.set(id, { id, label, state: 'running', phase: 'PREPARING', done: 0, total: 0, abort });
    this.changed();
    const running = (g: (t: Extract<ManagerTask, { state: 'running' }>) => ManagerTask) =>
      this.setTask(id, x => (x.state === 'running' ? { ...g(x), abort } : x));
    const job: Job = {
      signal: abort.signal,
      step: (phase, total, done) => { running(x => ({ ...x, phase, total: total ?? x.total, done: done ?? (total === undefined ? x.done : 0) })); this.changed(); },
      progress: (done, total) => { running(x => ({ ...x, done, total: total || x.total })); this.soon(); },
      label: text => running(x => ({ ...x, label: text })),
    };
    try { await f(job); this.tasks.delete(id); this.startup.delete(id); }
    catch (e) {
      if (abort.signal.aborted) this.tasks.delete(id);
      else this.setTask(id, x => ({ id, label: x.label, state: 'failed', error: (e as Error).message }));
    }
    this.changed();
  }
  /** The jobs of updateOurs, running or failed: what the start screen shows. */
  startupTasks(): ManagerTask[] { return [...this.startup].flatMap(id => { const x = this.tasks.get(id); if (!x) return []; const { abort: _a, ...job } = x; return [job]; }); }
  /** At startup: the app's own engines go to the version tested with this app (see stale), without asking. */
  async updateOurs() {
    const tested = (c: CatalogEngine, id: string) => { const b = c.builds.find(x => x.id === id), p = b && this.choices(c, b).tested; return p && cleanVersion(p.tag); };
    const list = stale(this.reg.data, e => this.reg.owns(e.path) && this.reg.available(e), tested);
    for (const x of list) this.startup.add(x.id);
    if (list.length) this.changed();
    await Promise.all(list.map(x => this.install(x.id, x.build)));
  }
  cancel(id: string) {
    if (this.startup.delete(id)) this.changed();
    const job = this.tasks.get(id);
    if (!job) return;
    if (job.state === 'failed') { this.tasks.delete(id); this.changed(); } else job.abort?.abort();
  }

  install(id: string, buildId?: string, newer = false) {
    const c = ENGINES.find(e => e.id === id);
    const b = c?.builds.find(x => x.id === (buildId ?? c.builds[0]?.id));
    if (!c || !b) return Promise.resolve();
    if (this.reg.data.declined?.includes(id)) this.reg.update(d => undeclined(d, id), 'quietly');
    return this.task(id, c.name, job => this.doInstall(c, b, job, newer));
  }

  private async doInstall(c: CatalogEngine, b: Build, job: Job, newer = false) {
    const pick = this.choices(c, b)[newer ? 'newer' : 'tested'];
    if (!pick) throw new Error(t('NO_FILE_SUITABLE_FOR_THIS'));
    const version = cleanVersion(pick.tag);
    // The same program is already installed for another game: that file is used, without downloading it again.
    const have = reusable(this.reg.data, this.reg, c, version, b.id);
    if (have) {
      job.step('TESTING');
      await this.adoptAll(c, this.reg.abs(have.path), version, b.id, job.signal);
      return;
    }
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    await mkdir(tmp);
    try {
      let last: Error | null = null;
      // The nets that go beside the executable, checked like it; downloaded once, even if several executables are tried.
      const nets = join(tmp, 'nets');
      let netsReady = false;
      const fetchNets = async () => {
        if (netsReady) return;
        await mkdir(nets);
        for (const x of pick.beside) {
          const sum = /^sha256:([0-9a-f]{64})$/i.exec(x.digest ?? '')?.[1];
          if (!sum) throw new Error(`${x.name}: ${t('PROJECT_DOES_NOT_PUBLISH_SHA')}`);
          job.step('DOWNLOADING', x.size);
          await download(x.browser_download_url, join(nets, x.name), { sha256: sum, signal: job.signal, progress: (d, n) => job.progress(d, n || x.size) });
        }
        netsReady = true;
      };
      for (const a of pick.assets) {
        const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(a.digest ?? '')?.[1];
        if (!sha256) { last = new Error(t('PROJECT_DOES_NOT_PUBLISH_SHA')); continue; }
        job.step('DOWNLOADING', a.size);
        const file = join(tmp, 'file');
        await download(a.browser_download_url, file, { sha256, signal: job.signal, progress: (d, n) => job.progress(d, n || a.size) });
        job.step('TESTING');
        const out = join(tmp, 'x');
        await remove(out);
        let placed = '';
        try {
          const exe = await unpack(file, a.name, out, exeOf(c, this.target), this.target.platform === 'win32');
          if (pick.beside.length) {
            await fetchNets();
            job.step('TESTING');
            for (const x of pick.beside) await rename(join(nets, x.name), join(dirname(exe), x.name));
            placed = dirname(exe);
          }
          // Leela without a net cannot search: here it only has to introduce itself, the search is tried with the net.
          const { name, noEval } = await probe(exe, [], { search: !c.nets, game: c.game, dialect: c.dialect });
          job.signal.throwIfAborted();
          const home = join(this.reg.dir, 'engines', `${c.same ?? c.id}-${version}-${randomId(3)}`);
          await mkdir(dirname(home));
          await rename(out, home);
          const path = join(home, exe.slice(out.length + 1));
          this.apply(adopted(this.reg.data, c, this.reg.rel(path), name, version, b.id, noEval));
          await this.adoptAll(c, path, version, b.id, job.signal);
          return;
        } catch (e) {
          if (job.signal.aborted) throw e;
          last = new Error(`${a.name}: ${(e as Error).message}`);
          // Not the right executable: its nets go back for the next one (downloaded again if they cannot).
          if (placed) for (const x of pick.beside) await rename(join(placed, x.name), join(nets, x.name)).catch(() => { netsReady = false; });
        }
      }
      throw last ?? new Error(t('INSTALLATION_FAILED'));
    } finally { await remove(tmp).catch(() => {}); }
  }

  /** Installs the same file for the other games that use it too, each with its own test. Those that fail stay as they were. */
  private async adoptAll(c: CatalogEngine, exe: string, version: string, build: string, signal: AbortSignal) {
    for (const x of siblings(c)) {
      const e = this.reg.data.engines.find(y => y.id === x.id);
      if (e && this.reg.abs(e.path) === exe) continue;
      if (!e && x !== c && this.reg.data.declined?.includes(x.id)) continue; // removed on purpose from that game
      try {
        const { name, noEval } = await probe(exe, [], { search: true, game: x.game, dialect: x.dialect });
        signal.throwIfAborted();
        this.apply(adopted(this.reg.data, x, this.reg.rel(exe), name, version, build, noEval));
      } catch (err) { if (x === c || signal.aborted) throw err; }
    }
  }

  /** Downloads a net; if Leela is missing and installable, installs Leela first. */
  addNet(id: string, buildId?: string) {
    const n = NETS.find(x => x.id === id);
    if (!n) return Promise.resolve();
    return this.task(id, tx(n.name), async job => {
      // Several nets requested together: Leela is installed once, the others wait.
      const before = this.lc0Turn; let free = () => {};
      this.lc0Turn = new Promise(r => (free = r));
      await before;
      try {
        const lc0 = this.reg.data.lc0;
        if (!lc0 || !exists(this.reg.abs(lc0.path))) {
          const c = must(ENGINES.find(e => e.nets), 'the Leela entry of the catalogue');
          const b = c.builds.find(x => x.id === buildId) ?? at(c.builds, 0);
          if (!b.assets[platformKey(this.target)]) throw new Error(t('FIRST_CHOOSE_YOUR_LEELA_LC0'));
          await this.doInstall(c, b, job);
        }
      } finally { free(); }
      job.signal.throwIfAborted();
      await this.doNet(n, job);
    });
  }
  private async doNet(n: CatalogNet, job: Job) {
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    const file = join(this.reg.dir, 'nets', basename(new URL(n.url).pathname));
    await mkdir(tmp); await mkdir(dirname(file));
    try {
      const part = join(tmp, 'net.pb.gz');
      job.step('DOWNLOADING_NET', n.mb * 1e6);
      await download(n.url, part, { signal: job.signal, progress: (d, all) => job.progress(d, all) });
      job.step('TESTING');
      await checkNet(part);
      const { path } = must(this.reg.data.lc0, 'lc0, installed just before');
      await probe(this.reg.abs(path), [], { options: { WeightsFile: part }, search: true });
      job.signal.throwIfAborted();
      await rename(part, file);
      this.reg.put({ id: `net-${n.id}`, name: n.name, path, source: LC0_ID, net: n.id, options: { WeightsFile: this.reg.rel(file) }, maxThreads: 2, ...defined({ nodes: n.nodes }) });
    } finally { await remove(tmp).catch(() => {}); }
  }

  /** Downloads the tablebases (6 pieces need those up to 5 first). Each file is checked against its SHA-256 and put
   *  in place as soon as it arrives: if the download stops, it resumes from the next file. */
  installTb(id: TbSet) {
    const set = TB_SETS.find(x => x.id === id);
    if (!set) return Promise.resolve();
    return this.task('tablebase', t(set.name), async job => {
      for (const s of TB_SETS.filter(x => x.men <= set.men)) if (!this.reg.data.tablebase?.sets.includes(s.id)) await this.doTb(s, job);
    });
  }
  private async doTb(set: (typeof TB_SETS)[number], job: Job) {
    const files = this.tb.tables[set.id], dir = tbDir(this.reg), from = tbFrom(this.reg.data, set.id);
    const bytes = (fs: typeof files) => fs.reduce((a, f) => a + f[1], 0);
    let done = bytes(files.slice(0, from));
    job.label(t(set.name)); job.step('DOWNLOADING', bytes(files), done);
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    await mkdir(dir); await mkdir(tmp);
    try {
      for (const [i, [name, size, sha256]] of files.entries()) {
        if (i < from) continue;
        const part = join(tmp, name), before = done;
        await download(tbUrl(this.tb.base, set.id, name), part, { sha256, signal: job.signal, progress: d => job.progress(before + d) });
        await rename(part, join(dir, name));
        done = before + size; job.progress(done);
        this.reg.update(d => tbFileDone(d, set.id, i + 1), 'quietly');
      }
    } finally { await remove(tmp).catch(() => {}); }
    this.reg.update(d => tbSetDone(d, set.id));
  }
  /** Removes a set of tablebases (those up to 5 pieces take the 6 along), after the engines have let go of them. */
  async removeTb(id: TbSet) {
    if (!this.reg.data.tablebase || this.tasks.get('tablebase')?.state === 'running') return;
    const { data, gone } = tbRemoved(this.reg.data, id);
    this.reg.update(() => data);
    await sleep(1200);
    const dir = tbDir(this.reg);
    if (!this.reg.data.tablebase) await remove(dir).catch(() => {});
    else for (const s of gone) for (const [name] of this.tb.tables[s]) await remove(join(dir, name)).catch(() => {});
  }

  /** Engine chosen by the user on disk. If it accepts Leela nets, it becomes our lc0. */
  addCustom(path: string) {
    return this.task('custom', basename(path), async job => {
      job.step('TESTING');
      // Engines of other games that do not speak UCI: USI (shogi, YaneuraOu…) and Hub (draughts, Scan, started with "hub").
      const OTHER = {
        usi: { args: [] as string[], game: 'shogi' as const, dialect: { usi: true } },
        hub: { args: ['hub'], game: 'draughts' as const, dialect: { hub: true } },
      };
      const asOther = async (kind: keyof typeof OTHER) => {
        const { args, game, dialect } = OTHER[kind], { name } = await probe(path, args, { search: false, dialect, helloMs: 5_000 });
        await probe(path, args, { search: true, game, dialect });
        this.reg.put({ id: `custom-${randomId(4)}`, name, path, game, dialect, ...(args.length ? { args } : {}) });
      };
      // Scan is recognised by its name: no waiting for the other protocols. (Not by its scan.ini: in the app
      // "exists" says yes until Rust has checked, and every chosen file would look like Scan.)
      if (/scan/i.test(basename(path))) {
        const err = await asOther('hub').then(() => null, (e: Error) => e);
        if (!err) return;
        throw new Error(t('IT_LOOKS_LIKE_SCAN_BUT', { error: err.message }));
      }
      const uci = await probe(path, [], { search: false, helloMs: 5_000 }).then(v => ({ ok: true as const, v }), (e: Error) => ({ ok: false as const, e }));
      if (!uci.ok) {
        for (const kind of ['usi', 'hub'] as const) if (await asOther(kind).then(() => true, () => false)) return;
        throw new Error(t('IT_DOES_NOT_LOOK_LIKE', { error: uci.e.message }));
      }
      const { name, options } = uci.v;
      if (options.has('WeightsFile')) {
        this.apply(adopted(this.reg.data, must(ENGINES.find(e => e.nets), 'the Leela entry of the catalogue'), this.reg.rel(path), name, cleanVersion(name), undefined));
        return;
      }
      // Pikafish is recognised by its name; the others are taken as chess engines.
      const xq = /pikafish/i.test(name) ? { game: 'xiangqi' as const, dialect: { ranksFromZero: true } } : {};
      const { noEval } = await probe(path, [], { search: true, ...xq });
      this.reg.put({ id: `custom-${randomId(4)}`, name, path, stockfish: /^Stockfish\b/.test(name), ...(noEval ? { noEval } : {}), ...xq });
    });
  }

  remove(id: string) {
    const ch = removed(this.reg.data, id);
    if (ch) this.apply(ch);
  }

  /** Asks the engine which options it has, the first time its page is opened. */
  async loadOptions(id: string) {
    const e = this.reg.data.engines.find(x => x.id === id);
    if (!e || !this.reg.available(e) || this.defs.get(e.path)?.list.length) return;
    try { this.defs.set(e.path, { list: (await probe(this.reg.abs(e.path), e.args ?? [], { search: false, dialect: e.dialect })).defs }); }
    catch (err) { this.defs.set(e.path, { list: [], error: (err as Error).message }); }
    this.changed();
  }
  configure(m: Extract<ClientMsg, { t: 'mgr-config' }>) {
    const e = this.reg.data.engines.find(x => x.id === m.id);
    const def = m.option && e ? this.defs.get(e.path)?.list.find(o => o.name === m.option?.name) : undefined;
    const next = configured(this.reg.data, m, def, cores());
    if (next) this.reg.update(() => next);
  }
  resetConfig(id: string) {
    const next = reset(this.reg.data, id);
    if (next) this.reg.update(() => next);
  }
  settings(threads: number, hash: number) {
    this.reg.update(d => withSettings(d, threads, hash, cores()));
  }
}

/** The versions cache on disk: anything unreadable means starting from scratch. */
function readCache(text: string | null): Map<string, { at: number; list: Release[] }> {
  try {
    const rows = JSON.parse(text ?? '[]') as unknown;
    if (!Array.isArray(rows)) return new Map();
    return new Map(rows.flatMap(r => Array.isArray(r) && typeof r[0] === 'string' && typeof r[1]?.at === 'number' ? [[r[0], { at: r[1].at, list: parseReleases(r[1].list) }] as const] : []));
  } catch { return new Map(); }
}

export const entryOptions = (reg: Registry, e: Entry): Record<string, string> =>
  ({ ...tbOptions(reg, e), ...Object.fromEntries(Object.entries(e.options ?? {}).map(([k, v]) => [k, k === 'WeightsFile' ? reg.abs(v) : v])) });
