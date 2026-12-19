import { EventEmitter } from 'node:events';
import { basename, dirname, join } from 'node:path';
import type { ClientMsg, ManagerState, ManagerTask, OptionDef } from '../shared/types.ts';
import { cleanOption, parseOption } from '../shared/uci.ts';
import TESTED from './tested.json' with { type: 'json' };
import { staticEval } from './aux.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import type { GameId } from '../shared/games/types.ts';
import { rulesReady } from './games.ts';
import { ENGINES, NETS, siblings, cleanVersion, compareVersions, exeOf, pickAssets, platformKey, type Build, type CatalogEngine, type CatalogNet, type CpuTarget, type Release } from './catalog.ts';
import { checkNet, download, unpack } from '#host/download.ts';
import { UciProcess } from '#host/process.ts';
import type { Entry, Registry } from './registry.ts';
import { TABLES, TB_BASE, TB_SETS, tbDir, tbMen, tbOptions, tbUrl, type TbSet, type TbTables } from './tablebase.ts';
import { cores, exists, getJson, mkdir, randomId, readText, remove, rename, thisMachine, writeText } from '#host/sys.ts';

/** Collaudo: il motore deve presentarsi e cercare davvero, nel suo gioco. Con la CPU sbagliata muore qui, non in mano all'utente. */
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
      if (!r.play(r.start, move)) throw new Error('non ha proposto una mossa valida');
    }
    let noEval = false;
    // Il resto dell'app si basa su UCI; "eval" no. Se cambia, "Valore pezzi" perde solo il confronto fra case.
    if (o.search && /^Stockfish\b/.test(name)) noEval = await staticEval(p, START).then(v => v === null, () => true);
    return { noEval, name, options: new Set(p.options), defs: hello.flatMap(l => parseOption(l) ?? []) };
  } finally { p.kill(); }
}

// GitHub concede 60 richieste l'ora per indirizzo IP: l'elenco delle versioni si tiene su disco.
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CACHE_MS = 6 * 60 * 60_000;

/** Installa, aggiorna e rimuove motori e reti. Uno solo per processo; emette "state". */
export class Manager extends EventEmitter {
  canPick = false;
  private reg: Registry;
  private target: CpuTarget;
  private tasks = new Map<string, ManagerTask & { abort?: AbortController }>();
  private releases = new Map<string, { at: number; list: Release[] }>();
  /** opzioni dichiarate, per eseguibile: cambiano solo se cambia il file */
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
    this.cacheFile = join(reg.dir, 'versioni.json');
    try { this.releases = new Map(JSON.parse(readText(this.cacheFile) ?? '[]')); } catch { /* prima volta */ }
    reg.on('change', () => this.changed());
    this.shareCopies();
  }

  private changed() { this.emit('state'); this.lastEmit = Date.now(); }
  private soon() { // avanzamento: al massimo cinque volte al secondo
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
          return { id: b.id, label: b.label, version: p && cleanVersion(p.tag), mb: p && p.assets[0].size / 1e6, newer: n && cleanVersion(n.tag), newerMb: n && n.assets[0].size / 1e6 };
        });
        const good = (builds.find(b => b.id === mine?.build) ?? builds[0])?.version;
        const d = mine?.version && good ? Math.sign(compareVersions(mine.version, good)) : null;
        return {
          id: c.id, name: c.name, about: c.about, license: c.license, home: `https://github.com/${c.repo}`, nets: !!c.nets, builds, game: c.game ?? 'chess',
          blocked: builds.length ? undefined : c.unsupported?.[this.target.platform] ?? 'Nessuna versione pubblicata per questo sistema.',
          installed: mine ? { version: mine.version, managed: mine.managed, ok: mine.ok, build: mine.build, noEval: 'noEval' in mine && !!mine.noEval, vs: d === null ? 'unknown' as const : d < 0 ? 'older' as const : d > 0 ? 'newer' as const : 'tested' as const } : undefined,
        };
      }),
      nets: NETS.map(n => ({ id: n.id, name: n.name, group: n.group, about: n.about, mb: n.mb, recommended: !!n.recommended, installed: engines.some(e => e.net === n.id) })),
      entries: engines.map(e => {
        const d = this.defs.get(e.path);
        return {
          id: e.id, name: e.name, path: this.reg.abs(e.path), ok: this.reg.available(e), parent: e.net && 'lc0', net: e.net, game: e.game ?? 'chess',
          custom: !e.source && !ENGINES.some(c => c.id === e.id), threads: e.threads ?? null, hash: e.hash ?? null, fixedNodes: !!e.nodes,
          options: d?.list.map(o => ({ ...o, value: e.options?.[o.name] ?? o.def })), optionsError: d?.error,
        };
      }),
      tablebase: {
        dir: tbDir(this.reg), men: tbMen(this.reg),
        sets: TB_SETS.map(x => {
          const files = this.tb.tables[x.id], tb = this.reg.data.tablebase;
          return { id: x.id, name: x.name, about: x.about, men: x.men, files: files.length, bytes: files.reduce((a, f) => a + f[1], 0),
            installed: !!tb?.sets.includes(x.id), partial: tb?.next?.set === x.id ? tb.next.i : 0 };
        }),
      },
      tasks: [...this.tasks.values()].map(({ abort: _a, ...t }) => t),
      threads, hash, cores: cores(), checking: this.checking, offline: this.offline, canPick: this.canPick, dir: this.reg.dir,
    };
  }

  /** La versione provata è scritta nell'app; quella più nuova, se c'è, la dice GitHub. */
  private choices(c: CatalogEngine, b: Build) {
    const tested = pickAssets(b, this.tested[c.same ?? c.id] ?? [], this.target);
    const last = pickAssets(b, this.releases.get(c.repo)?.list ?? [], this.target);
    const newer = last && (!tested || compareVersions(cleanVersion(last.tag), cleanVersion(tested.tag)) > 0) ? last : null;
    return { tested: tested ?? undefined, newer: newer ?? undefined };
  }

  /** Chiede a GitHub se ci sono versioni più nuove. Succede solo quando si apre il gestore, e può fallire senza danni. */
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
    catch { throw new Error('GitHub non è raggiungibile: controlla la connessione.'); }
    if (res.status === 403 || res.status === 429) throw new Error('GitHub ha messo un limite temporaneo alle richieste: riprova fra un\'ora.');
    if (!res.json) throw new Error(`GitHub ha risposto ${res.status}.`);
    const list = (res.json as Release[]).filter(r => !r.draft && !r.prerelease).map((r): Release => ({
      tag_name: r.tag_name, draft: false, prerelease: false,
      assets: r.assets.map(a => ({ name: a.name, size: a.size, digest: a.digest, browser_download_url: a.browser_download_url })),
    }));
    this.releases.set(c.repo, { at: Date.now(), list });
    try { writeText(this.cacheFile, JSON.stringify([...this.releases])); } catch { /* è solo una cache */ }
    return list;
  }

  private async task(id: string, label: string, f: (t: ManagerTask, s: AbortSignal) => Promise<void>) {
    const old = this.tasks.get(id);
    if (old && !old.error) return;
    const abort = new AbortController();
    const t: ManagerTask & { abort?: AbortController } = { id, label, phase: 'Preparo', done: 0, total: 0, abort };
    this.tasks.set(id, t); this.changed();
    try { await f(t, abort.signal); this.tasks.delete(id); }
    catch (e) {
      if (abort.signal.aborted) this.tasks.delete(id);
      else { t.error = (e as Error).message; t.abort = undefined; }
    }
    this.changed();
  }
  cancel(id: string) {
    const t = this.tasks.get(id);
    if (!t) return;
    if (t.error) { this.tasks.delete(id); this.changed(); } else t.abort?.abort();
  }

  install(id: string, buildId?: string, newer = false) {
    const c = ENGINES.find(e => e.id === id);
    const b = c?.builds.find(x => x.id === (buildId ?? c.builds[0].id));
    if (!c || !b) return Promise.resolve();
    if (this.reg.data.declined?.includes(id)) this.reg.data.declined = this.reg.data.declined.filter(x => x !== id);
    return this.task(id, c.name, (t, s) => this.doInstall(c, b, t, s, newer));
  }

  private async doInstall(c: CatalogEngine, b: Build, t: ManagerTask, signal: AbortSignal, newer = false) {
    const pick = this.choices(c, b)[newer ? 'newer' : 'tested'];
    if (!pick) throw new Error('nessun file adatto a questo computer nelle ultime versioni');
    const version = cleanVersion(pick.tag);
    // Lo stesso programma è già installato per un altro gioco: si usa quel file, senza scaricarlo di nuovo.
    const have = siblings(c).map(x => this.reg.data.engines.find(e => e.id === x.id))
      .find(e => e && e.version === version && e.build === b.id && this.reg.owns(e.path) && this.reg.available(e));
    if (have) {
      t.phase = 'Collaudo'; this.changed();
      await this.adoptAll(c, this.reg.abs(have.path), version, b.id, signal);
      return;
    }
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    await mkdir(tmp);
    try {
      let last: Error | null = null;
      for (const a of pick.assets) {
        const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(a.digest ?? '')?.[1];
        if (!sha256) { last = new Error('il progetto non pubblica la firma SHA-256 di questo file: non lo installo'); continue; }
        t.phase = 'Scarico'; t.done = 0; t.total = a.size;
        const file = join(tmp, 'file');
        await download(a.browser_download_url, file, { sha256, signal, progress: (d, n) => { t.done = d; t.total = n || a.size; this.soon(); } });
        t.phase = 'Collaudo'; this.changed();
        const out = join(tmp, 'x');
        await remove(out);
        try {
          const exe = await unpack(file, a.name, out, exeOf(c, this.target), this.target.platform === 'win32');
          // Leela senza rete non può cercare: qui basta che si presenti, la ricerca si prova con la rete.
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
      throw last ?? new Error('installazione non riuscita');
    } finally { await remove(tmp).catch(() => {}); }
  }

  /** Installa lo stesso file anche per gli altri giochi che lo usano, ognuno col suo collaudo. Chi non lo supera resta com'era. */
  private async adoptAll(c: CatalogEngine, exe: string, version: string, build: string, signal: AbortSignal) {
    for (const x of siblings(c)) {
      const e = this.reg.data.engines.find(y => y.id === x.id);
      if (e && this.reg.abs(e.path) === exe) continue;
      if (!e && x !== c && this.reg.data.declined?.includes(x.id)) continue; // tolto apposta da quel gioco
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
      // Un aggiornamento non deve far perdere le impostazioni.
      this.reg.put({ id: c.id, name, path, source: c.id, version, build, stockfish: c.id === 'stockfish', game: c.game, dialect: c.dialect, noEval: noEval || undefined, options: old?.options, threads: old?.threads, hash: old?.hash });
      if (old) void this.trash(old.path);
    }
  }
  /** La cartella dell'app che contiene un file installato ("engines/fairy-14.0.1-abc"). */
  private home(path: string) {
    const [kind, first] = this.reg.rel(this.reg.abs(path)).split(/[\\/]/);
    return first ? join(kind, first) : null;
  }
  /** Cancella solo ciò che l'app stessa ha installato e che nessun'altra voce usa più,
   *  dopo aver lasciato ai processi il tempo di chiudersi. */
  private async trash(path: string) {
    if (!this.reg.owns(path)) return;
    const home = this.home(path);
    if (!home) return;
    await new Promise(r => setTimeout(r, 1200));
    const { engines, lc0 } = this.reg.data;
    const used = [...engines.flatMap(e => [e.path, e.options?.WeightsFile]), lc0?.path].some(p => p && this.reg.owns(p) && this.home(p) === home);
    if (!used) await remove(join(this.reg.dir, home)).catch(() => {});
  }
  /** Fairy-Stockfish installato due volte (prima che lo si condividesse fra i giochi): resta un file solo. */
  private shareCopies() {
    // Un gioco nuovo servito da un file già installato (Fairy-Stockfish per le varianti degli scacchi):
    // risulta subito installato, senza scaricare niente; salvo che l'utente l'abbia tolto apposta.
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

  /** Scarica una rete; se Leela manca ed è installabile, prima installa Leela. */
  addNet(id: string, buildId?: string) {
    const n = NETS.find(x => x.id === id);
    if (!n) return Promise.resolve();
    return this.task(id, n.name, async (t, signal) => {
      // Più reti chieste insieme: Leela si installa una volta sola, le altre aspettano.
      const before = this.lc0Turn; let free = () => {};
      this.lc0Turn = new Promise(r => (free = r));
      await before;
      try { if (!this.reg.data.lc0 || !exists(this.reg.abs(this.reg.data.lc0.path))) {
        const c = ENGINES.find(e => e.nets)!;
        const b = c.builds.find(x => x.id === buildId) ?? c.builds[0];
        if (!b.assets[platformKey(this.target)]) throw new Error('prima indica il tuo eseguibile di Leela (lc0)');
        await this.doInstall(c, b, t, signal);
      } } finally { free(); }
      signal.throwIfAborted();
      await this.doNet(n, t, signal);
    });
  }
  private async doNet(n: CatalogNet, t: ManagerTask, signal: AbortSignal) {
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    const file = join(this.reg.dir, 'nets', basename(new URL(n.url).pathname));
    await mkdir(tmp); await mkdir(dirname(file));
    try {
      const part = join(tmp, 'net.pb.gz');
      t.phase = 'Scarico la rete'; t.done = 0; t.total = n.mb * 1e6;
      await download(n.url, part, { signal, progress: (d, all) => { t.done = d; t.total = all || t.total; this.soon(); } });
      t.phase = 'Collaudo'; this.changed();
      await checkNet(part);
      const { path } = this.reg.data.lc0!;
      await probe(this.reg.abs(path), [], { options: { WeightsFile: part }, search: true });
      signal.throwIfAborted();
      await rename(part, file);
      this.reg.put({ id: `net-${n.id}`, name: n.name, path, source: 'lc0', net: n.id, options: { WeightsFile: this.reg.rel(file) }, maxThreads: 2, nodes: n.nodes });
    } finally { await remove(tmp).catch(() => {}); }
  }

  /** Scarica le tablebase (le 6 pezzi vogliono prima quelle fino a 5). Ogni file è controllato col suo SHA-256 e messo
   *  al suo posto appena arrivato: se il download si interrompe, si riprende dal file dopo. */
  installTb(id: TbSet) {
    const set = TB_SETS.find(x => x.id === id);
    if (!set) return Promise.resolve();
    return this.task('tablebase', set.name, async (t, signal) => {
      for (const s of TB_SETS.filter(x => x.men <= set.men)) if (!this.reg.data.tablebase?.sets.includes(s.id)) await this.doTb(s.id, t, signal);
    });
  }
  private async doTb(set: TbSet, t: ManagerTask, signal: AbortSignal) {
    const files = this.tb.tables[set], dir = tbDir(this.reg);
    const tb = (this.reg.data.tablebase ??= { sets: [] });
    const from = tb.next?.set === set ? tb.next.i : 0;
    t.label = TB_SETS.find(x => x.id === set)!.name; t.phase = 'Scarico';
    t.total = files.reduce((a, f) => a + f[1], 0); t.done = files.slice(0, from).reduce((a, f) => a + f[1], 0);
    this.changed();
    const tmp = join(this.reg.dir, 'tmp', randomId(6));
    await mkdir(dir); await mkdir(tmp);
    try {
      for (let i = from; i < files.length; i++) {
        const [name, size, sha256] = files[i], part = join(tmp, name), before = t.done;
        await download(tbUrl(this.tb.base, set, name), part, { sha256, signal, progress: d => { t.done = before + d; this.soon(); } });
        await rename(part, join(dir, name));
        t.done = before + size;
        tb.next = { set, i: i + 1 };
        this.reg.save();
      }
    } finally { await remove(tmp).catch(() => {}); }
    tb.sets = TB_SETS.map(x => x.id).filter(x => x === set || tb.sets.includes(x));
    delete tb.next;
    this.reg.commit();
  }
  /** Toglie un gruppo di tablebase (quelle fino a 5 pezzi portano via anche le 6), dopo che i motori le hanno lasciate. */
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

  /** Motore scelto dall'utente sul disco. Se accetta reti Leela, diventa il nostro lc0. */
  addCustom(path: string) {
    return this.task('custom', basename(path), async t => {
      t.phase = 'Collaudo'; this.changed();
      // Motori di altri giochi che non parlano UCI: USI (shogi, YaneuraOu…) e Hub (dama, Scan, avviato con "hub").
      const OTHER = {
        usi: { args: [] as string[], game: 'shogi' as const, dialect: { usi: true } },
        hub: { args: ['hub'], game: 'draughts' as const, dialect: { hub: true } },
      };
      const asOther = async (kind: keyof typeof OTHER) => {
        const o = OTHER[kind], { name } = await probe(path, o.args, { search: false, dialect: o.dialect, helloMs: 5_000 });
        await probe(path, o.args, { search: true, game: o.game, dialect: o.dialect });
        this.reg.put({ id: `custom-${randomId(4)}`, name, path, ...o, args: o.args.length ? o.args : undefined });
      };
      // Scan si riconosce dal nome: niente attese per gli altri protocolli. (Non dal suo scan.ini: nell'app
      // "exists" risponde sì finché Rust non ha controllato, e ogni file scelto sembrerebbe Scan.)
      if (/scan/i.test(basename(path))) {
        const err = await asOther('hub').then(() => null, (e: Error) => e);
        if (!err) return;
        throw new Error(`sembra Scan, ma non risponde come motore Hub (${err.message})`);
      }
      let first: Error | null = null;
      const uci = await probe(path, [], { search: false, helloMs: 5_000 }).catch((e: Error) => { first = e; return null; });
      if (!uci) {
        for (const kind of ['usi', 'hub'] as const) if (await asOther(kind).then(() => true, () => false)) return;
        throw new Error(`non sembra un motore UCI, USI o Hub (${first!.message})`);
      }
      const { name, options } = uci;
      if (options.has('WeightsFile')) {
        const lc0 = ENGINES.find(e => e.nets)!;
        this.adopt(lc0, path, name, cleanVersion(name), undefined);
        return;
      }
      // Pikafish si riconosce dal nome; gli altri si considerano motori di scacchi.
      const xq = /pikafish/i.test(name) ? { game: 'xiangqi' as const, dialect: { ranksFromZero: true } } : {};
      const { noEval } = await probe(path, [], { search: true, ...xq });
      this.reg.put({ id: `custom-${randomId(4)}`, name, path, stockfish: /^Stockfish\b/.test(name), noEval: noEval || undefined, ...xq });
    });
  }

  remove(id: string) {
    const isLc0 = ENGINES.find(e => e.nets)!.id === id;
    if (isLc0) { // con Leela se ne vanno anche le voci che la usano, reti comprese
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

  /** Chiede al motore quali opzioni ha, la prima volta che se ne apre la scheda. */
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
