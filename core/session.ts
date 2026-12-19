import { posOf } from '../shared/games/chess.ts';
import { GAMES, type GameId } from '../shared/games/index.ts';
import type { ClientMsg, ServerMsg } from '../shared/types.ts';
import { replay, rulesReady } from './games.ts';
import { AnalysisEngine } from './engine.ts';
import { AuxEngine, Cancelled } from './aux.ts';
import { Humans } from './human.ts';
import { entryOptions, type Manager } from './manager.ts';
import { EngineOpponent, pickHuman, strengthOf } from './opponent.ts';
import type { Entry, Registry } from './registry.ts';
import { tbMen } from './tablebase.ts';

const gameOf = (e: Entry): GameId => e.game ?? 'chess';
export interface Session { receive(m: ClientMsg): void; close(): void }

/** Una finestra (o scheda) con i suoi motori. Non sa se i messaggi viaggiano su WebSocket o IPC. */
export function openSession(reg: Registry, mgr: Manager, emit: (m: ServerMsg) => void): Session {
  let closed = false;
  const send = (m: ServerMsg) => { if (!closed) emit(m); };
  const engines = new Map<string, { rev: string; en: AnalysisEngine }>();
  let aux: AuxEngine | null = null, auxRev = '';
  let managing = false;
  // Le impostazioni dell'utente (es. forza limitata) non toccano le domande brevi: conta solo il programma.
  const auxRevOf = (e: Entry) => JSON.stringify([e.path, e.args, e.dialect]);
  const revOf = (e: Entry) => JSON.stringify([e.path, e.args, entryOptions(reg, e), e.dialect]);
  let reviewJob = -1;

  // Per gli scacchi le domande brevi usano "eval", che ha solo Stockfish; per gli altri giochi il primo motore installato.
  const auxConf = (game: GameId = 'chess') => game === 'chess'
    ? reg.data.engines.find(e => e.stockfish && gameOf(e) === 'chess' && reg.available(e))
    : reg.data.engines.find(e => gameOf(e) === game && !e.nodes && reg.available(e));
  const getAux = (game: GameId) => {
    const e = auxConf(game);
    if (!e) throw new Error(game === 'chess' ? 'per questa funzione serve Stockfish: installalo da "Gestisci motori".' : 'per questa funzione serve un motore di questo gioco: installalo da "Gestisci motori".');
    if (aux && auxRev !== auxRevOf(e)) { aux.dispose(); aux = null; }
    auxRev = auxRevOf(e);
    return (aux ??= new AuxEngine(reg.abs(e.path), e.args ?? [], Math.max(1, Math.floor(reg.data.threads / 3)), e.dialect));
  };
  /** Se Stockfish viene sostituito mentre risponde, si rifà la domanda a quello nuovo. */
  const retry = async <T>(f: () => Promise<T>): Promise<T> => {
    try { return await f(); }
    catch (e) { if (e instanceof Cancelled && !closed) return f(); throw e; }
  };
  const ask = <T>(game: GameId, f: (a: AuxEngine) => Promise<T>) => retry(() => f(getAux(game)));

  let humans: Humans | null = null, humansPath = '', humanJob = -1;
  const maia = () => reg.data.engines.flatMap(e => {
    const elo = Number(/^maia-(\d+)$/.exec(e.net ?? '')?.[1]);
    return elo && reg.available(e) ? [{ elo, e }] : [];
  }).sort((a, b) => a.elo - b.elo);
  const getHumans = (e: Entry) => {
    const path = auxRevOf(e);
    if (humans && path !== humansPath) { humans.dispose(); humans = null; }
    humansPath = path;
    return (humans ??= new Humans(reg.abs(e.path), e.args ?? []));
  };
  const getEngine = (e: Entry) => {
    let en = engines.get(e.id)?.en;
    if (!en) {
      en = new AnalysisEngine(reg.abs(e.path), e.args ?? [], entryOptions(reg, e), {
        snap: (job, snap) => send({ t: 'snap', job, engine: e.id, snap }),
        status: (job, status, detail) => send({ t: 'status', job, engine: e.id, status, detail, caps: en!.caps }),
      }, e.dialect);
      engines.set(e.id, { rev: revOf(e), en });
    }
    return en;
  };

  /** L'avversario nella partita contro il computer: uno solo per volta. */
  let opponent: { rev: string; en: EngineOpponent } | null = null;
  const getOpponent = (e: Entry) => {
    const rev = revOf(e);
    if (opponent?.rev !== rev) { opponent?.en.dispose(); opponent = { rev, en: new EngineOpponent(reg.abs(e.path), e.args ?? [], Math.max(1, Math.floor(reg.data.threads / 2)), entryOptions(reg, e), e.dialect) }; }
    return opponent.en;
  };

  const hello = () => send({
    t: 'hello', threads: reg.data.threads, levels: maia().map(l => l.elo), tb: tbMen(reg),
    aux: Object.fromEntries(GAMES.flatMap(g => { const a = auxConf(g.id); return a ? [[g.id, a.id]] : []; })),
    engines: reg.data.engines.map(e => ({ id: e.id, name: e.name, available: reg.available(e), slot: e.slot,
      rev: JSON.stringify([revOf(e), e.threads ?? reg.data.threads, e.hash ?? reg.data.hash]), human: !!e.nodes, game: e.game ?? 'chess', strength: strengthOf(e) })),
  });
  const sendManager = () => { if (managing) send({ t: 'mgr', state: mgr.state() }); };
  /** Motori aggiunti, aggiornati o tolti: chi gira con una versione vecchia va chiuso. */
  const onChange = () => {
    for (const [id, { rev, en }] of engines) {
      const e = reg.data.engines.find(x => x.id === id);
      if (!e || revOf(e) !== rev) { en.dispose(); engines.delete(id); }
    }
    if (aux && !GAMES.some(g => { const a = auxConf(g.id); return a && auxRevOf(a) === auxRev; })) { aux.dispose(); aux = null; }
    if (humans && !maia().some(l => auxRevOf(l.e) === humansPath)) { humans.dispose(); humans = null; }
    if (opponent && !reg.data.engines.some(e => revOf(e) === opponent!.rev)) { opponent.en.dispose(); opponent = null; }
    hello();
  };
  reg.on('change', onChange);
  mgr.on('state', sendManager);

  async function handle(m: ClientMsg) {
    switch (m.t) {
      case 'analyse': {
        const game = m.game ?? 'chess', { start, end, black } = replay(await rulesReady(game), m.fen, m.moves);
        // Un motore riceve solo posizioni del suo gioco.
        const active = reg.data.engines.filter(e => m.engines.includes(e.id) && reg.available(e) && gameOf(e) === game);
        for (const [id, { en }] of engines) if (!active.some(e => e.id === id)) { en.dispose(); engines.delete(id); }
        if (end) { for (const { en } of engines.values()) en.stop(); return; }
        const threads = Math.max(1, Math.floor(reg.data.threads / Math.max(1, active.length)));
        for (const e of active) getEngine(e).analyse({
          id: m.job, fen: start, moves: m.moves, black,
          threads: e.threads ?? Math.min(threads, e.maxThreads ?? threads), hash: e.hash ?? reg.data.hash, nodes: e.nodes,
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
      case 'xray': { // solo scacchi
        const { start } = replay(await rulesReady('chess'), m.fen, []);
        const r = await ask('chess', a => a.xray(start, !auxConf()?.noEval));
        return send(typeof r === 'string' ? { t: 'xray', job: m.job, values: null, reason: r } : { t: 'xray', job: m.job, ...r });
      }
      case 'verify': {
        // Si gioca la mossa e si cerca dalla posizione dopo: l'errore di orizzonte sparisce.
        const game = m.game ?? 'chess', { start, end, black } = replay(await rulesReady(game), m.fen, [m.move]);
        if (end) return send({ t: 'verify', job: m.job, move: m.move, score: end.winner ? { mate: end.winner === 'white' ? 1 : -1 } : { cp: 0 }, reply: [] });
        const r = await ask(game, a => a.search(start, [m.move], black, 300_000));
        if (r.lines[0]) send({ t: 'verify', job: m.job, move: m.move, score: r.lines[0].score, reply: r.lines[0].pv });
        return;
      }
      case 'human': { // Maia: solo scacchi
        humanJob = m.job;
        const { start, last: fen, end } = replay(await rulesReady('chess'), m.fen, m.moves), last = posOf(fen);
        if (end) return;
        const levels: { elo: number; moves: Record<string, number> }[] = [];
        try {
          for (const { elo } of maia()) {
            if (humanJob !== m.job) return; // si è già passati a un'altra posizione
            // La rete si cerca a ogni tentativo: se lc0 viene aggiornato mentre risponde, si riprova con quello nuovo.
            const moves = await retry(() => {
              const e = maia().find(l => l.elo === elo)?.e;
              if (!e) throw new Error(`la rete Maia ${elo} è stata tolta`);
              return getHumans(e).ask(reg.abs(e.options!.WeightsFile), start, m.moves, last);
            });
            levels.push({ elo, moves });
          }
        } catch (e) { if (e instanceof Cancelled) throw e; return send({ t: 'human', job: m.job, levels: [], reason: `Maia non risponde: ${(e as Error).message}` }); }
        return send({ t: 'human', job: m.job, levels });
      }
      case 'review': {
        reviewJob = m.job;
        try {
          const game = m.game ?? 'chess', rules = await rulesReady(game), { start, fens: positions } = replay(rules, m.fen, m.moves);
          const nodes = Math.min(5_000_000, Math.max(10_000, Math.trunc(m.nodes) || 0));
          for (let ply = 0; ply < positions.length && reviewJob === m.job && !closed; ply++) {
            const end = rules.ending(positions[ply]);
            if (end) {
              send({ t: 'review', job: m.job, total: positions.length, point: { ply, pv: [], score: end.winner ? { mate: end.winner === 'white' ? 1 : -1 } : { cp: 0 } } });
              continue;
            }
            const s = await ask(game, a => a.search(start, m.moves.slice(0, ply), rules.turn(positions[ply]) === 'black', nodes, 2));
            const l = s.lines[0];
            if (l) send({ t: 'review', job: m.job, total: positions.length, point: { ply, score: l.score, best: l.pv[0], pv: l.pv, second: s.lines[1] && { move: s.lines[1].pv[0], score: s.lines[1].score } } });
          }
          if (reviewJob === m.job) send({ t: 'review-end', job: m.job });
        } catch (e) { send({ t: 'review-end', job: m.job, error: (e as Error).message }); }
        return;
      }
      case 'review-stop': reviewJob = -1; return;
      case 'play': {
        const game = m.game ?? 'chess', rules = await rulesReady(game), { start, last, end } = replay(rules, m.fen, m.moves);
        if (end) return;
        const o = m.opponent;
        try {
          // Il motore si cerca a ogni tentativo: se viene aggiornato mentre pensa, si riprova con quello nuovo.
          const move = o.kind === 'maia'
            ? pickHuman(await retry(() => {
              const l = maia().find(x => x.elo === o.elo);
              if (!l) throw new Error(`la rete Maia ${o.elo} non è installata`);
              return getHumans(l.e).ask(reg.abs(l.e.options!.WeightsFile), start, m.moves, posOf(last));
            }))
            : await retry(() => {
              const e = reg.data.engines.find(x => x.id === o.id);
              if (!e || !reg.available(e) || gameOf(e) !== game) throw new Error('questo motore non è più installato');
              return getOpponent(e).move(start, m.moves, u => rules.play(last, u)?.uci ?? null, { elo: o.elo, limit: strengthOf(e) });
            });
          send({ t: 'played', job: m.job, move });
        } catch (e) {
          if (e instanceof Cancelled) throw e;
          send({ t: 'played', job: m.job, move: null, reason: `Il computer non risponde: ${(e as Error).message}` });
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
  return {
    receive: m => { if (!closed) handle(m).catch(e => { if (!(e instanceof Cancelled)) send({ t: 'error', message: (e as Error).message }); }); },
    close: () => { closed = true; reviewJob = -1; reg.off('change', onChange); mgr.off('state', sendManager); for (const { en } of engines.values()) en.dispose(); aux?.dispose(); humans?.dispose(); opponent?.en.dispose(); },
  };
}
