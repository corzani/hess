import { defined } from '../shared/fp.ts';
import { posOf } from '../shared/games/chess.ts';
import { GAMES, type GameId } from '../shared/games/index.ts';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { replay, rulesReady } from './games.ts';
import { AnalysisEngine } from './engine.ts';
import { AuxEngine, Cancelled } from './auxengine.ts';
import { Humans } from './human.ts';
import { entryOptions, type Manager } from './manager.ts';
import { EngineOpponent, humanDelay, pickHuman, strengthOf } from './opponent.ts';
import type { Entry, Registry } from './registry.ts';
import { tbMen } from './tablebase.ts';
import { t } from '../shared/i18n.ts';

const gameOf = (e: Entry): GameId => e.game ?? 'chess';
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
/** A hint is the engine's best move: as deep as the cross-check, a moment's search. */
const HINT_NODES = 300_000;
export interface Session { receive(m: ClientMsg): void; close(): void }

/** A window (or tab) with its engines. It does not know whether messages travel over WebSocket or IPC. */
export function openSession(reg: Registry, mgr: Manager, emit: (m: ServerMsg) => void): Session {
  let closed = false;
  const send = (m: ServerMsg) => { if (!closed) emit(m); };
  const engines = new Map<string, { rev: string; en: AnalysisEngine }>();
  let aux: AuxEngine | null = null, auxRev = '';
  let managing = false;
  // The user's settings (e.g. limited strength) do not affect quick queries: only the program counts.
  const auxRevOf = (e: Entry) => JSON.stringify([e.path, e.args, e.dialect]);
  const revOf = (e: Entry) => JSON.stringify([e.path, e.args, entryOptions(reg, e), e.dialect]);
  let reviewJob = -1;

  // For chess quick queries use "eval", which only Stockfish has; for the other games the first installed engine.
  const auxConf = (game: GameId = 'chess') => game === 'chess'
    ? reg.data.engines.find(e => e.stockfish && gameOf(e) === 'chess' && reg.available(e))
    : reg.data.engines.find(e => gameOf(e) === game && !e.nodes && reg.available(e));
  const getAux = (game: GameId) => {
    const e = auxConf(game);
    if (!e) throw new Error(t(game === 'chess' ? 'THIS_FEATURE_NEEDS_STOCKFISH_INSTALL' : 'THIS_FEATURE_NEEDS_ENGINE_FOR'));
    if (aux && auxRev !== auxRevOf(e)) { aux.dispose(); aux = null; }
    auxRev = auxRevOf(e);
    return (aux ??= new AuxEngine(reg.abs(e.path), e.args ?? [], Math.max(1, Math.floor(reg.data.threads / 3)), e.dialect));
  };
  /** If Stockfish is replaced while answering, the question is asked again to the new one. */
  const retry = async <T>(f: () => Promise<T>): Promise<T> => {
    try { return await f(); }
    catch (e) { if (e instanceof Cancelled && !closed) return f(); throw e; }
  };
  const ask = <T>(game: GameId, f: (a: AuxEngine) => Promise<T>) => retry(() => f(getAux(game)));

  let humans: Humans | null = null, humansPath = '', humanJob = -1;
  const maia = () => reg.data.engines.flatMap(e => {
    const elo = Number(/^maia-(\d+)$/.exec(e.net ?? '')?.[1]), weights = e.options?.WeightsFile;
    return elo && weights && reg.available(e) ? [{ elo, e, weights: reg.abs(weights) }] : [];
  }).sort((a, b) => a.elo - b.elo);
  const getHumans = (e: Entry) => {
    const path = auxRevOf(e);
    if (humans && path !== humansPath) { humans.dispose(); humans = null; }
    humansPath = path;
    return (humans ??= new Humans(reg.abs(e.path), e.args ?? []));
  };
  const getEngine = (e: Entry) => {
    const have = engines.get(e.id)?.en;
    if (have) return have;
    const en: AnalysisEngine = new AnalysisEngine(reg.abs(e.path), e.args ?? [], entryOptions(reg, e), {
      snap: (job, snap) => send({ t: 'snap', job, engine: e.id, snap }),
      status: (job, status, detail) => send({ t: 'status', job, engine: e.id, status, caps: en.caps, ...defined({ detail }) }),
    }, e.dialect);
    engines.set(e.id, { rev: revOf(e), en });
    return en;
  };

  /** The engines that play: one per seat (seat 0 against the user; 0 and 1 when two engines play each other), each in its own process. */
  const opponents = new Map<number, { rev: string; en: EngineOpponent }>();
  const getOpponent = (e: Entry, seat: number) => {
    const rev = revOf(e), have = opponents.get(seat);
    if (have?.rev === rev) return have.en;
    have?.en.dispose();
    const en = new EngineOpponent(reg.abs(e.path), e.args ?? [], Math.max(1, Math.floor(reg.data.threads / 2)), entryOptions(reg, e), e.dialect);
    opponents.set(seat, { rev, en });
    return en;
  };

  const hello = () => send({
    t: 'hello', threads: reg.data.threads, levels: maia().map(l => l.elo), tb: tbMen(reg),
    aux: Object.fromEntries(GAMES.flatMap(g => { const a = auxConf(g.id); return a ? [[g.id, a.id]] : []; })),
    engines: reg.data.engines.map(e => ({ id: e.id, name: e.name, available: reg.available(e), slot: e.slot,
      rev: JSON.stringify([revOf(e), e.threads ?? reg.data.threads, e.hash ?? reg.data.hash]), human: !!e.nodes, game: e.game ?? 'chess', ...defined({ strength: strengthOf(e) }) })),
  });
  let startup = '';
  const sendManager = () => {
    const tasks = mgr.startupTasks(), k = JSON.stringify(tasks);
    if (k !== startup) { startup = k; send({ t: 'startup', tasks }); }
    if (managing) send({ t: 'mgr', state: mgr.state() });
  };
  /** Engines added, updated or removed: those running an old version must be closed. */
  const onChange = () => {
    for (const [id, { rev, en }] of engines) {
      const e = reg.data.engines.find(x => x.id === id);
      if (!e || revOf(e) !== rev) { en.dispose(); engines.delete(id); }
    }
    if (aux && !GAMES.some(g => { const a = auxConf(g.id); return a && auxRevOf(a) === auxRev; })) { aux.dispose(); aux = null; }
    if (humans && !maia().some(l => auxRevOf(l.e) === humansPath)) { humans.dispose(); humans = null; }
    for (const [seat, o] of opponents) if (!reg.data.engines.some(e => revOf(e) === o.rev)) { o.en.dispose(); opponents.delete(seat); }
    hello();
  };
  reg.on('change', onChange);
  mgr.on('state', sendManager);

  async function handle(m: ClientMsg) {
    switch (m.t) {
      case 'analyse': {
        const game = m.game ?? 'chess', { start, end, black } = replay(await rulesReady(game), m.fen, m.moves);
        // An engine receives only positions of its own game.
        const active = reg.data.engines.filter(e => m.engines.includes(e.id) && reg.available(e) && gameOf(e) === game);
        for (const [id, { en }] of engines) if (!active.some(e => e.id === id)) { en.dispose(); engines.delete(id); }
        if (end) { for (const { en } of engines.values()) en.stop(); return; }
        const threads = Math.max(1, Math.floor(reg.data.threads / Math.max(1, active.length)));
        for (const e of active) getEngine(e).analyse({
          id: m.job, fen: start, moves: m.moves, black,
          threads: e.threads ?? Math.min(threads, e.maxThreads ?? threads), hash: e.hash ?? reg.data.hash, ...defined({ nodes: e.nodes }),
          multipv: Math.min(8, Math.max(1, Math.trunc(m.multipv) || 1)),
          movetime: m.movetime === null ? null : Math.max(100, Math.trunc(m.movetime) || 1000),
        });
        return;
      }
      case 'stop': for (const { en } of engines.values()) en.stop(); return;
      case 'threat': {
        const game = m.game ?? 'chess', rules = await rulesReady(game), { start } = replay(rules, m.fen, []);
        const r = await ask(game, a => a.threat(rules, start));
        return send(typeof r === 'string' ? { t: 'threat', job: m.job, threat: null, reason: r } : { t: 'threat', job: m.job, threat: r });
      }
      case 'xray': { // chess only
        const { start } = replay(await rulesReady('chess'), m.fen, []);
        const r = await ask('chess', a => a.xray(start, !auxConf()?.noEval));
        return send(typeof r === 'string' ? { t: 'xray', job: m.job, values: null, reason: r } : { t: 'xray', job: m.job, ...r });
      }
      case 'verify': {
        // The move is played and the search starts from the position after: the horizon error disappears.
        const game = m.game ?? 'chess', { start, end, black } = replay(await rulesReady(game), m.fen, [m.move]);
        if (end) return send({ t: 'verify', job: m.job, move: m.move, score: end.winner ? { mate: end.winner === 'white' ? 1 : -1 } : { cp: 0 }, reply: [] });
        const r = await ask(game, a => a.search(start, [m.move], black, 300_000));
        if (r.lines[0]) send({ t: 'verify', job: m.job, move: m.move, score: r.lines[0].score, reply: r.lines[0].pv });
        return;
      }
      case 'hint': {
        const game = m.game ?? 'chess', { start, end, black } = replay(await rulesReady(game), m.fen, []);
        if (end) return send({ t: 'hint', job: m.job, pv: null, reason: t('GAME_IS_OVER_THERE_IS') });
        const line = (await ask(game, a => a.search(start, [], black, HINT_NODES))).lines[0], [head, ...rest] = line?.pv ?? [];
        return send(line && head ? { t: 'hint', job: m.job, pv: [head, ...rest], score: line.score } : { t: 'hint', job: m.job, pv: null, reason: t('THE_ENGINE_FOUND_NO_MOVE') });
      }
      case 'human': { // Maia: chess only
        humanJob = m.job;
        const { start, last: fen, end } = replay(await rulesReady('chess'), m.fen, m.moves), last = posOf(fen);
        if (end) return;
        const levels: { elo: number; moves: Record<string, number> }[] = [];
        try {
          for (const { elo } of maia()) {
            if (humanJob !== m.job) return; // already moved on to another position
            // The net is looked up at every attempt: if lc0 is updated while answering, it retries with the new one.
            const moves = await retry(() => {
              const l = maia().find(x => x.elo === elo);
              if (!l) throw new Error(t('MAIA_ELO_NET_HAS_BEEN', { elo }));
              return getHumans(l.e).ask(l.weights, start, m.moves, last);
            });
            levels.push({ elo, moves });
          }
        } catch (e) { if (e instanceof Cancelled) throw e; return send({ t: 'human', job: m.job, levels: [], reason: t('MAIA_DOES_NOT_ANSWER_ERROR', { error: (e as Error).message }) }); }
        return send({ t: 'human', job: m.job, levels });
      }
      case 'review': {
        reviewJob = m.job;
        try {
          const game = m.game ?? 'chess', rules = await rulesReady(game), { start, fens: positions } = replay(rules, m.fen, m.moves);
          const nodes = Math.min(5_000_000, Math.max(10_000, Math.trunc(m.nodes) || 0));
          for (const [ply, fen] of positions.entries()) {
            if (reviewJob !== m.job || closed) break;
            const end = rules.ending(fen);
            if (end) {
              send({ t: 'review', job: m.job, total: positions.length, point: { ply, pv: [], score: end.winner ? { mate: end.winner === 'white' ? 1 : -1 } : { cp: 0 } } });
              continue;
            }
            const s = await ask(game, a => a.search(start, m.moves.slice(0, ply), rules.turn(fen) === 'black', nodes, 2));
            const [l, two] = s.lines;
            if (l) send({ t: 'review', job: m.job, total: positions.length, point: { ply, score: l.score, best: l.pv[0], pv: l.pv, ...(two ? { second: { move: two.pv[0], score: two.score } } : {}) } });
          }
          if (reviewJob === m.job) send({ t: 'review-end', job: m.job });
        } catch (e) { send({ t: 'review-end', job: m.job, error: (e as Error).message }); }
        return;
      }
      case 'review-stop': reviewJob = -1; return;
      case 'play': {
        const game = m.game ?? 'chess', rules = await rulesReady(game), { start, last, end } = replay(rules, m.fen, m.moves);
        if (end) return;
        const o = m.opponent, asked = Date.now(), c = m.clock;
        try {
          // The engine is looked up at every attempt: if it is updated while thinking, it retries with the new one.
          let move: string;
          if (o.kind === 'maia') {
            const probs = await retry(() => {
              const l = maia().find(x => x.elo === o.elo);
              if (!l) throw new Error(t('MAIA_ELO_NET_IS_NOT', { elo: o.elo }));
              return getHumans(l.e).ask(l.weights, start, m.moves, posOf(last));
            });
            move = pickHuman(probs);
            // With the clock Maia also takes the time a person would.
            if (c) {
              const white = rules.turn(last) === 'white';
              const wait = humanDelay(probs, { elo: o.elo, ply: rules.ply(last), left: white ? c.wtime : c.btime, inc: white ? c.winc : c.binc });
              await sleep(Math.max(0, wait - (Date.now() - asked)));
            }
          } else move = await retry(() => {
            const e = reg.data.engines.find(x => x.id === o.id);
            if (!e || !reg.available(e) || gameOf(e) !== game) throw new Error(t('THIS_ENGINE_IS_NO_LONGER'));
            return getOpponent(e, m.seat ?? 0).move(start, m.moves, u => rules.play(last, u)?.uci ?? null, defined({ elo: o.elo, limit: strengthOf(e), clock: c, movetime: m.movetime }));
          });
          send({ t: 'played', job: m.job, move });
        } catch (e) {
          if (e instanceof Cancelled) throw e;
          send({ t: 'played', job: m.job, move: null, reason: t('COMPUTER_DOES_NOT_ANSWER_ERROR', { error: (e as Error).message }) });
        }
        return;
      }
      case 'mgr-open': managing = true; sendManager(); return mgr.refresh();
      case 'mgr-close': managing = false; return;
      case 'mgr-install': return mgr.install(m.id, m.build, m.newer);
      case 'mgr-net': return mgr.addNet(m.id, m.build);
      case 'mgr-cancel': mgr.cancel(m.id); return;
      case 'mgr-remove': mgr.remove(m.id); return;
      case 'mgr-options': return mgr.loadOptions(m.id);
      case 'mgr-config': mgr.configure(m); return;
      case 'mgr-reset': mgr.resetConfig(m.id); return;
      case 'mgr-settings': mgr.settings(m.threads, m.hash); return;
      case 'mgr-tb': return mgr.installTb(m.id);
      case 'mgr-tb-remove': return mgr.removeTb(m.id);
    }
  }

  hello();
  sendManager();
  return {
    receive: m => { if (!closed) handle(m).catch(e => { if (!(e instanceof Cancelled)) send({ t: 'error', message: (e as Error).message }); }); },
    close: () => { closed = true; reviewJob = -1; reg.off('change', onChange); mgr.off('state', sendManager); for (const { en } of engines.values()) en.dispose(); aux?.dispose(); humans?.dispose(); for (const o of opponents.values()) o.en.dispose(); },
  };
}
