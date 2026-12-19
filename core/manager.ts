import { EventEmitter } from 'node:events';
import { basename, dirname, join } from 'node:path';
import type { ClientMsg, ManagerState, ManagerTask, OptionDef } from '../shared/types.ts';
import { cleanOption, parseOption } from '../shared/uci.ts';
import TESTED from './tested.json' with { type: 'json' };
import { staticEval } from './aux.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import type { GameId } from '../shared/games/types.ts';
import { rulesReady } from './games.ts';
import { ENGINES, NETS, netName, siblings, cleanVersion, compareVersions, exeOf, pickAssets, platformKey, type Build, type CatalogEngine, type CatalogNet, type CpuTarget, type Release } from './catalog.ts';
import { checkNet, download, unpack } from '#host/download.ts';
import { UciProcess } from '#host/process.ts';
import type { Entry, Registry } from './registry.ts';
import { TABLES, TB_BASE, TB_SETS, tbDir, tbMen, tbOptions, tbUrl, type TbSet, type TbTables } from './tablebase.ts';
import { cores, exists, getJson, mkdir, randomId, readText, remove, rename, thisMachine, writeText } from '#host/sys.ts';
import { t, tx } from '../shared/i18n.ts';

/** Test: the engine must introduce itself and really search, in its own game. With the wrong CPU it dies here, not in the user's hands. */
async function probe(path: string, args: string[], o: { options?: Record<string, string>; search: boolean; game?: GameId; dialect?: Dialect; helloMs?: number }): Promise<{ name: string; options: Set<string>; defs: OptionDef[]; noEval: boolean }> {
  const p = new UciProcess(path, args, o.dialect);
  try {
    const hello = await p.request('uci', l => l.trim() === 'uciok', o.helloMs ?? 30_000);
    const name = hello.find(l => l.startsWith('id name '))?.slice(8).trim() ?? basename(path);
    if (o.dialect?.variant) p.setOption('UCI_Variant', o.dialect.variant);
    for (const [k, v] of Object.entries(o.options ?? {})) p.setOption(k, v);
    if (o.search) {
      await p.request('isready', l => l.trim() === 'readyok', 180_000);
      const r = await rulesReady(o.game ?? 'chess');
      const out = await p.request(`position fen ${r.start}\ngo nodes 50`, l => l.startsWith('bestmove'), 120_000);
      const move = out.at(-1)!.split(/\s+/)[1] ?? '';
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

/** Installs, updates and removes engines and nets. One per process; emits "state". */
export class Manager extends EventEmitter {
  canPick = false;
  private reg: Registry;
  private target: CpuTarget;
  private tasks = new Map<string, ManagerTask & { abort?: AbortController }>();
  private releases = new Map<string, { at: number; list: Release[] }>();
  /** declared options, per executable: they change only if the file changes */
  private defs = new Map<string, { list: OptionDef[]; error?: string }>();
  private cacheFile: string;
  private lc0Turn: Promise<void> = Promise.resolve();
  private checking = false;
  private offline = '';
  private lastEmit = 0;
  private timer: NodeJS.Timeout | null = null;

  private tested: Record<string, Release[]>;
  private tb: { tables: TbTables; base: string };

  constructor(reg: Registry, target = thisMachine(), tested: Record<string, Release[]> = TESTED, tb = { tables: TABLES, base: TB_BASE }) {
    super();
    this.setMaxListeners(0);
    this.reg = reg; this.target = target; this.tested = tested; this.tb = tb;
    this.cacheFile = join(reg.dir, 'releases.json');
    try { this.releases = new Map(JSON.parse(readText(this.cacheFile) ?? '[]')); } catch { /* first time */ }
    reg.on('change', () => this.changed());
    this.shareCopies();
  }

  private changed() { this.emit('state'); this.lastEmit = Date.now(); }
  private soon() { // progress: at most five times a second
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.changed(); }, Math.max(0, 200 - (Date.now() - this.lastEmit)));
  }

  state(): ManagerState {
    const { engines, lc0, threads, hash } = this.reg.data;
    return {
      engines: ENGINES.map(c => {
        const mine = c.nets ? lc0 && { ...lc0, managed: this.reg.owns(lc0.path), ok: exists(this.reg.abs(lc0.path)) }
          : (e => e && { noEval: e.noEval, version: e.version, build: e.build, managed: this.reg.owns(e.path), ok: this.reg.available(e) })(engines.find(e => e.id === c.id));
        const builds = c.builds.filter(b => b.assets[platformKey(this.target)]).map(b => {
          const { tested: p, newer: n } = this.choices(c, b);
          return { id: b.id, label: b.label && t(b.label), version: p && cleanVersion(p.tag), mb: p && p.assets[0].size / 1e6, newer: n && cleanVersion(n.tag), newerMb: n && n.assets[0].size / 1e6 };
        });
        const good = (builds.find(b => b.id === mine?.build) ?? builds[0])?.version;
        const d = mine?.version && good ? Math.sign(compareVersions(mine.version, good)) : null;
        return {
          id: c.id, name: c.name, about: t(c.about), license: c.license, home: `https://github.com/${c.repo}`, nets: !!c.nets, builds, game: c.game ?? 'chess',
          blocked: builds.length ? undefined : t(c.unsupported?.[this.target.platform] ?? 'NO_VERSION_RELEASED_FOR_THIS'),
          installed: mine ? { version: mine.version, managed: mine.managed, ok: mine.ok, build: mine.build, noEval: 'noEval' in mine && !!mine.noEval, vs: d === null ? 'unknown' as const : d < 0 ? 'older' as const : d > 0 ? 'newer' as const : 'tested' as const } : undefined,
        };
      }),
      nets: NETS.map(n => ({ id: n.id, name: tx(n.name), group: n.group, about: t(n.about, n.elo ? { elo: n.elo } : undefined), mb: n.mb, recommended: !!n.recommended, installed: engines.some(e => e.net === n.id) })),
      entries: engines.map(e => {
        const d = this.defs.get(e.path);
        return {
          id: e.id, name: netName(e) ?? e.name, path: this.reg.abs(e.path), ok: this.reg.available(e), parent: e.net && 'lc0', net: e.net, game: e.game ?? 'chess',
          custom: !e.source && !ENGINES.some(c => c.id === e.id), threads: e.threads ?? null, hash: e.hash ?? null, fixedNodes: !!e.nodes,
          options: d?.list.map(o => ({ ...o, value: e.options?.[o.name] ?? o.def })), optionsError: d?.error,
        };
      }),
      tablebase: {
        dir: tbDir(this.reg), men: tbMen(this.reg),
        sets: TB_SETS.map(x => {
          const files = this.tb.tables[x.id], tb = this.reg.data.tablebase;
          return { id: x.id, name: t(x.name), about: t(x.about), men: x.men, files: files.length, bytes: files.reduce((a, f) => a + f[1], 0),
            installed: !!tb?.sets.includes(x.id), partial: tb?.next?.set === x.id ? tb.next.i : 0 };
        }),
      },
      tasks: [...this.tasks.values()].map(({ abort: _a, ...job }) => job),
      threads, hash, cores: cores(), checking: this.checking, offline: this.offline, canPick: this.canPick, dir: this.reg.dir,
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
    const list = (res.json as Release[]).filter(r => !r.draft && !r.prerelease).map((r): Release => ({
      tag_name: r.tag_name, draft: false, prerelease: false,
      assets: r.assets.map(a => ({ name: a.name, size: a.size, digest: a.digest, browser_download_url: a.browser_download_url })),
    }));
    this.releases.set(c.repo, { at: Date.now(), list });
    try { writeText(this.cacheFile, JSON.stringify([...this.releases])); } catch { /* it is only a cache */ }
    return list;
  }

  private async task(id: string, label: string, f: (job: ManagerTask, s: AbortSignal) => Promise<void>) {
    const old = this.tasks.get(id);
    if (old && !old.error) return;
    const abort = new AbortController();
    const job: ManagerTask & { abort?: AbortController } = { id, label, phase: 'PREPARING', done: 0, total: 0, abort };
    this.tasks.set(id, job); this.changed();
    try { await f(job, abort.signal); this.tasks.delete(id); }
    catch (e) {
      if (abort.signal.aborted) this.tasks.delete(id);
      else { job.error = (e as Error).message; job.abort = undefined; }
    }
    this.changed();
  }
  cancel(id: string) {
    const job = this.tasks.get(id);
    if (!job) return;
    if (job.error) { this.tasks.delete(id); this.changed(); } else job.abort?.abort();
  }

  install(id: string, buildId?: string, newer = false) {
    const c = ENGINES.find(e => e.id === id);
    const b = c?.builds.find(x => x.id === (buildId ?? c.builds[0].id));
    if (!c || !b) return Promise.resolve();
    if (this.reg.data.declined?.includes(id)) this.reg.data.declined = this.reg.data.declined.filter(x => x !== id);
    return this.task(id, c.name, (job, s) => this.doInstall(c, b, job, s, newer));
  }

  private async doInstall(c: CatalogEngine, b: Build, job: ManagerTask, signal: AbortSignal, newer = false) {
    const pick = this.choices(c, b)[newer ? 'newer' : 'tested'];
    if (!pick) throw new Error(t('NO_FILE_SUITABLE_FOR_THIS'));
    const version = cleanVersion(pick.tag);
    // The same program is already installed for another game: that file is used, without downloading it again.
    const have = siblings(c).map(x => this.reg.data.engines.find(e => e.id === x.id))
      .find(e => e && e.version === version && e.build === b.id && this.reg.owns(e.path) && this.reg.available(e));
    if (have) {
      job.phase = 'TESTING'; this.changed();
      await this.adoptAll(c, this.reg.abs(have.path), version, b.id, signal);
      return;
    }
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    await mkdir(tmp);
    try {
      let last: Error | null = null;
      for (const a of pick.assets) {
        const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(a.digest ?? '')?.[1];
        if (!sha256) { last = new Error(t('PROJECT_DOES_NOT_PUBLISH_SHA')); continue; }
        job.phase = 'DOWNLOADING'; job.done = 0; job.total = a.size;
        const file = join(tmp, 'file');
        await download(a.browser_download_url, file, { sha256, signal, progress: (d, n) => { job.done = d; job.total = n || a.size; this.soon(); } });
        job.phase = 'TESTING'; this.changed();
        const out = join(tmp, 'x');
        await remove(out);
        try {
          const exe = await unpack(file, a.name, out, exeOf(c, this.target), this.target.platform === 'win32');
          // Leela without a net cannot search: here it only has to introduce itself, the search is tried with the net.
          const { name, noEval } = await probe(exe, [], { search: !c.nets, game: c.game, dialect: c.dialect });
          signal.throwIfAborted();
          const home = join(this.reg.dir, 'engines', `${c.same ?? c.id}-${version}-${randomId(3)}`);
          await mkdir(dirname(home));
          await rename(out, home);
          const path = join(home, exe.slice(out.length + 1));
          this.adopt(c, path, name, version, b.id, noEval);
          await this.adoptAll(c, path, version, b.id, signal);
          return;
        } catch (e) { if (signal.aborted) throw e; last = new Error(`${a.name}: ${(e as Error).message}`); }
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
        this.adopt(x, exe, name, version, build, noEval);
      } catch (err) { if (x === c || signal.aborted) throw err; }
    }
  }

  private adopt(c: CatalogEngine, exe: string, name: string, version: string | undefined, build: string | undefined, noEval = false) {
    const path = this.reg.rel(exe);
    if (c.nets) {
      const old = this.reg.data.lc0?.path;
      this.reg.data.lc0 = { path, version, build };
      for (const e of this.reg.data.engines) if (e.net) e.path = path;
      this.reg.commit();
      if (old) void this.trash(old);
    } else {
      const old = this.reg.data.engines.find(e => e.id === c.id);
      // An update must not lose the settings.
      this.reg.put({ id: c.id, name, path, source: c.id, version, build, stockfish: c.id === 'stockfish', game: c.game, dialect: c.dialect, noEval: noEval || undefined, options: old?.options, threads: old?.threads, hash: old?.hash });
      if (old) void this.trash(old.path);
    }
  }
  /** The app folder holding an installed file ("engines/fairy-14.0.1-abc"). */
  private home(path: string) {
    const [kind, first] = this.reg.rel(this.reg.abs(path)).split(/[\\/]/);
    return first ? join(kind, first) : null;
  }
  /** Deletes only what the app itself installed and no other entry uses any more,
   *  after giving the processes time to close. */
  private async trash(path: string) {
    if (!this.reg.owns(path)) return;
    const home = this.home(path);
    if (!home) return;
    await new Promise(r => setTimeout(r, 1200));
    const { engines, lc0 } = this.reg.data;
    const used = [...engines.flatMap(e => [e.path, e.options?.WeightsFile]), lc0?.path].some(p => p && this.reg.owns(p) && this.home(p) === home);
    if (!used) await remove(join(this.reg.dir, home)).catch(() => {});
  }
  /** Fairy-Stockfish installed twice (before it was shared among games): one file remains. */
  private shareCopies() {
    // A new game served by a file already installed (Fairy-Stockfish for the chess variants):
    // it is installed right away, without downloading anything; unless the user removed it on purpose.
    for (const c of ENGINES) {
      if (this.reg.data.engines.some(e => e.id === c.id) || this.reg.data.declined?.includes(c.id)) continue;
      const have = siblings(c).map(x => this.reg.data.engines.find(e => e.id === x.id)).find(e => e && this.reg.owns(e.path) && this.reg.available(e));
      if (!have) continue;
      this.reg.put({ id: c.id, name: have.name, path: have.path, source: c.id, version: have.version, build: have.build, game: c.game, dialect: c.dialect, noEval: have.noEval });
    }
    for (const c of ENGINES.filter(x => x.same)) {
      const [main, dup] = [c.same!, c.id].map(id => this.reg.data.engines.find(e => e.id === id));
      if (!main || !dup || main.path === dup.path || main.version !== dup.version || main.build !== dup.build) continue;
      if (!this.reg.owns(main.path) || !this.reg.owns(dup.path) || !this.reg.available(main)) continue;
      const old = dup.path;
      this.reg.put({ ...dup, path: main.path });
      void this.trash(old);
    }
  }

  /** Downloads a net; if Leela is missing and installable, installs Leela first. */
  addNet(id: string, buildId?: string) {
    const n = NETS.find(x => x.id === id);
    if (!n) return Promise.resolve();
    return this.task(id, tx(n.name), async (job, signal) => {
      // Several nets requested together: Leela is installed once, the others wait.
      const before = this.lc0Turn; let free = () => {};
      this.lc0Turn = new Promise(r => (free = r));
      await before;
      try { if (!this.reg.data.lc0 || !exists(this.reg.abs(this.reg.data.lc0.path))) {
        const c = ENGINES.find(e => e.nets)!;
        const b = c.builds.find(x => x.id === buildId) ?? c.builds[0];
        if (!b.assets[platformKey(this.target)]) throw new Error(t('FIRST_CHOOSE_YOUR_LEELA_LC0'));
        await this.doInstall(c, b, job, signal);
      } } finally { free(); }
      signal.throwIfAborted();
      await this.doNet(n, job, signal);
    });
  }
  private async doNet(n: CatalogNet, job: ManagerTask, signal: AbortSignal) {
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    const file = join(this.reg.dir, 'nets', basename(new URL(n.url).pathname));
    await mkdir(tmp); await mkdir(dirname(file));
    try {
      const part = join(tmp, 'net.pb.gz');
      job.phase = 'DOWNLOADING_NET'; job.done = 0; job.total = n.mb * 1e6;
      await download(n.url, part, { signal, progress: (d, all) => { job.done = d; job.total = all || job.total; this.soon(); } });
      job.phase = 'TESTING'; this.changed();
      await checkNet(part);
      const { path } = this.reg.data.lc0!;
      await probe(this.reg.abs(path), [], { options: { WeightsFile: part }, search: true });
      signal.throwIfAborted();
      await rename(part, file);
      this.reg.put({ id: `net-${n.id}`, name: n.name, path, source: 'lc0', net: n.id, options: { WeightsFile: this.reg.rel(file) }, maxThreads: 2, nodes: n.nodes });
    } finally { await remove(tmp).catch(() => {}); }
  }

  /** Downloads the tablebases (6 pieces need those up to 5 first). Each file is checked against its SHA-256 and put
   *  in place as soon as it arrives: if the download stops, it resumes from the next file. */
  installTb(id: TbSet) {
    const set = TB_SETS.find(x => x.id === id);
    if (!set) return Promise.resolve();
    return this.task('tablebase', t(set.name), async (job, signal) => {
      for (const s of TB_SETS.filter(x => x.men <= set.men)) if (!this.reg.data.tablebase?.sets.includes(s.id)) await this.doTb(s.id, job, signal);
    });
  }
  private async doTb(set: TbSet, job: ManagerTask, signal: AbortSignal) {
    const files = this.tb.tables[set], dir = tbDir(this.reg);
    const tb = (this.reg.data.tablebase ??= { sets: [] });
    const from = tb.next?.set === set ? tb.next.i : 0;
    job.label = t(TB_SETS.find(x => x.id === set)!.name); job.phase = 'DOWNLOADING';
    job.total = files.reduce((a, f) => a + f[1], 0); job.done = files.slice(0, from).reduce((a, f) => a + f[1], 0);
    this.changed();
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    await mkdir(dir); await mkdir(tmp);
    try {
      for (let i = from; i < files.length; i++) {
        const [name, size, sha256] = files[i], part = join(tmp, name), before = job.done;
        await download(tbUrl(this.tb.base, set, name), part, { sha256, signal, progress: d => { job.done = before + d; this.soon(); } });
        await rename(part, join(dir, name));
        job.done = before + size;
        tb.next = { set, i: i + 1 };
        this.reg.save();
      }
    } finally { await remove(tmp).catch(() => {}); }
    tb.sets = TB_SETS.map(x => x.id).filter(x => x === set || tb.sets.includes(x));
    delete tb.next;
    this.reg.commit();
  }
  /** Removes a set of tablebases (those up to 5 pieces take the 6 along), after the engines have let go of them. */
  async removeTb(id: TbSet) {
    const tb = this.reg.data.tablebase, task = this.tasks.get('tablebase');
    if (!tb || (task && !task.error)) return;
    const men = TB_SETS.find(x => x.id === id)?.men ?? 99, gone = TB_SETS.filter(x => x.men >= men).map(x => x.id);
    tb.sets = tb.sets.filter(s => !gone.includes(s));
    if (tb.next && gone.includes(tb.next.set)) delete tb.next;
    if (!tb.sets.length && !tb.next) delete this.reg.data.tablebase;
    this.reg.commit();
    await new Promise(r => setTimeout(r, 1200));
    const dir = tbDir(this.reg);
    if (!this.reg.data.tablebase) await remove(dir).catch(() => {});
    else for (const s of gone) for (const [name] of this.tb.tables[s]) await remove(join(dir, name)).catch(() => {});
  }

  /** Engine chosen by the user on disk. If it accepts Leela nets, it becomes our lc0. */
  addCustom(path: string) {
    return this.task('custom', basename(path), async job => {
      job.phase = 'TESTING'; this.changed();
      // Engines of other games that do not speak UCI: USI (shogi, YaneuraOu…) and Hub (draughts, Scan, started with "hub").
      const OTHER = {
        usi: { args: [] as string[], game: 'shogi' as const, dialect: { usi: true } },
        hub: { args: ['hub'], game: 'draughts' as const, dialect: { hub: true } },
      };
      const asOther = async (kind: keyof typeof OTHER) => {
        const o = OTHER[kind], { name } = await probe(path, o.args, { search: false, dialect: o.dialect, helloMs: 5_000 });
        await probe(path, o.args, { search: true, game: o.game, dialect: o.dialect });
        this.reg.put({ id: `custom-${randomId(4)}`, name, path, ...o, args: o.args.length ? o.args : undefined });
      };
      // Scan is recognised by its name: no waiting for the other protocols. (Not by its scan.ini: in the app
      // "exists" says yes until Rust has checked, and every chosen file would look like Scan.)
      if (/scan/i.test(basename(path))) {
        const err = await asOther('hub').then(() => null, (e: Error) => e);
        if (!err) return;
        throw new Error(t('IT_LOOKS_LIKE_SCAN_BUT', { error: err.message }));
      }
      let first: Error | null = null;
      const uci = await probe(path, [], { search: false, helloMs: 5_000 }).catch((e: Error) => { first = e; return null; });
      if (!uci) {
        for (const kind of ['usi', 'hub'] as const) if (await asOther(kind).then(() => true, () => false)) return;
        throw new Error(t('IT_DOES_NOT_LOOK_LIKE', { error: first!.message }));
      }
      const { name, options } = uci;
      if (options.has('WeightsFile')) {
        const lc0 = ENGINES.find(e => e.nets)!;
        this.adopt(lc0, path, name, cleanVersion(name), undefined);
        return;
      }
      // Pikafish is recognised by its name; the others are taken as chess engines.
      const xq = /pikafish/i.test(name) ? { game: 'xiangqi' as const, dialect: { ranksFromZero: true } } : {};
      const { noEval } = await probe(path, [], { search: true, ...xq });
      this.reg.put({ id: `custom-${randomId(4)}`, name, path, stockfish: /^Stockfish\b/.test(name), noEval: noEval || undefined, ...xq });
    });
  }

  remove(id: string) {
    const isLc0 = ENGINES.find(e => e.nets)!.id === id;
    if (isLc0) { // with Leela go the entries that use it, nets included
      const { lc0, engines } = this.reg.data;
      const gone = engines.filter(e => e.net);
      this.reg.data.engines = engines.filter(e => !e.net);
      delete this.reg.data.lc0;
      this.reg.commit();
      if (lc0) void this.trash(lc0.path);
      for (const e of gone) void this.trash(e.options!.WeightsFile);
      return;
    }
    const e = this.reg.data.engines.find(x => x.id === id || (x.net && x.net === id));
    if (!e) return;
    const c = ENGINES.find(x => x.id === e.id);
    if (c && siblings(c).length > 1) this.reg.data.declined = [...new Set([...this.reg.data.declined ?? [], c.id])];
    this.reg.remove(e.id);
    void this.trash(e.net ? e.options!.WeightsFile : e.path);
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
    if (!e) return;
    const int = (v: number | null, lo: number, hi: number) => v === null || !Number.isFinite(v) ? undefined : Math.min(hi, Math.max(lo, Math.trunc(v)));
    if (m.threads !== undefined) e.threads = int(m.threads, 1, cores());
    if (m.hash !== undefined) e.hash = int(m.hash, 16, 65536);
    if (m.option) {
      const d = this.defs.get(e.path)?.list.find(o => o.name === m.option!.name);
      if (!d) return;
      const v = m.option.value === null ? d.def : cleanOption(d, m.option.value);
      const next = { ...e.options };
      if (v === d.def) delete next[d.name];
      else if (v !== null) next[d.name] = v;
      e.options = next;
    }
    this.reg.commit();
  }
  resetConfig(id: string) {
    const e = this.reg.data.engines.find(x => x.id === id);
    if (!e) return;
    delete e.threads; delete e.hash;
    e.options = e.options?.WeightsFile ? { WeightsFile: e.options.WeightsFile } : undefined;
    this.reg.commit();
  }

  settings(threads: number, hash: number) {
    this.reg.data.threads = Math.min(cores(), Math.max(1, Math.trunc(threads) || 1));
    this.reg.data.hash = Math.min(65536, Math.max(16, Math.trunc(hash) || 256));
    this.reg.commit();
  }
}

export const entryOptions = (reg: Registry, e: Entry): Record<string, string> =>
  ({ ...tbOptions(reg, e), ...Object.fromEntries(Object.entries(e.options ?? {}).map(([k, v]) => [k, k === 'WeightsFile' ? reg.abs(v) : v])) });
