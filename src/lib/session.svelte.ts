import type { WinBar } from './winbar';
import { INITIAL_FEN } from 'chessops/fen';
import type { ClientMsg, EngineInfo, EngineStatus, ManagerState, Opponent, ReviewPoint, ServerMsg, Snapshot } from '../../shared/types.ts';
import { fromForecast } from '../../shared/score.ts';
import { addMove, mainline, newTree, pathTo, posOf, readPgn, toPgn, treeFromPgn, type GameTree, type TreeNode } from './tree.ts';
import { lastOwnMove, outcome, pgnDate, resigned, type Match, type Result, type Side } from './play.ts';

declare global {
  interface Window { engineBridge?: { open(on: (m: ServerMsg) => void): void; send(m: ClientMsg): void; pickEngine(): void; bar?: WinBar } }
}

export interface EngineView { status: EngineStatus; snap?: Snapshot; caps?: { multipv: boolean; wdl: boolean }; detail?: string }
type Threat = Extract<ServerMsg, { t: 'threat' }>;
export type Verdict = Extract<ServerMsg, { t: 'verify' }>;
type Xray = Extract<ServerMsg, { t: 'xray' }>;
type Human = Extract<ServerMsg, { t: 'human' }>;

const KEY = 'chess-gui';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } })();

const reactive = (t: GameTree) => { const r = $state(t); return r; };

export type Tab = 'human' | 'compare' | 'time' | 'game';
class Session {
  connected = $state(false);
  managing = $state(false);
  manager = $state.raw<ManagerState | null>(null);
  engines = $state.raw<EngineInfo[]>([]);
  threads = $state(0);
  hasAux = $state(false);
  /** lo Stockfish delle domande brevi: è anche quello a cui si può limitare la forza */
  auxId = $state<string | null>(null);
  levels = $state.raw<number[]>([]);
  /** scheda da mostrare aprendo il gestore */
  managerAt = $state('');
  error = $state('');

  tree = $state<GameTree>(newTree());
  node = $state<TreeNode>(this.tree.root);
  games = $state.raw<{ label: string; load: () => void }[]>([]);
  orientation = $state<'white' | 'black'>('white');

  running = $state(true);
  active = $state<string[]>(saved.active ?? ['stockfish']);
  multipv = $state<number>(saved.multipv ?? 3);
  movetime = $state<number | null>(saved.movetime === undefined ? 30000 : saved.movetime);
  views = $state.raw<Record<string, EngineView>>({});

  threatOn = $state<boolean>(saved.threatOn ?? false);
  xrayOn = $state(false);
  /** scheda aperta in basso a destra; null = decide l'app */
  tab = $state<Tab | null>(saved.tab ?? null);
  shown = $derived<Tab>(this.tab ?? (this.levels.length ? 'human' : 'time'));
  human = $state.raw<Human | null>(null);
  threat = $state.raw<Threat | null>(null);
  xray = $state.raw<Xray | null>(null);
  /** controprova delle mosse proposte dal motore guida, per mossa */
  verdicts = $state.raw<Record<string, Verdict>>({});

  preview = $state.raw<{ fen: string; uci: string } | null>(null);

  review = $state.raw<Map<number, ReviewPoint>>(new Map());
  reviewTotal = $state(0);
  reviewing = $state(false);
  /** id dei nodi della linea analizzata, nell'ordine dei punti */
  reviewLine = $state.raw<{ id: number; uci: string }[]>([]);

  ended = $derived(posOf(this.node.fen).isEnd());
  /** il motore che guida frecce, barra e commento: il primo attivo nell'ordine fisso */
  primary = $derived.by(() => { const on = this.engines.filter(e => this.active.includes(e.id) && e.available); return (on.find(e => !e.human) ?? on[0])?.id; });

  /** identità dei motori accesi: se uno viene aggiornato, l'analisi riparte */
  private revs = $derived(this.engines.filter(e => this.active.includes(e.id) && e.available).map(e => e.id + e.rev).join('|'));

  private post: (m: ClientMsg) => void = () => {};
  private job = 0;
  private reviewJob = 0;
  private threatJob = 0;
  private xrayJob = 0;
  private humanJob = 0;
  private levelsKey = $derived(this.levels.join());

  maximized = $state(false);

  /** partita contro il computer in corso (o appena finita); null = analisi */
  match = $state.raw<Match | null>(saved.match ?? null);
  /** il computer sta scegliendo la mossa */
  thinking = $state(false);
  /** l'ultima posizione della partita */
  lastNode = $derived(mainline(this.tree.root).at(-1)!);
  myTurn = $derived(!!this.match && !this.match.result && !this.thinking && this.node.id === this.lastNode.id && this.node.fen.split(' ')[1] === this.match.side[0]);
  canUndo = $derived(!!this.match && !!lastOwnMove(mainline(this.tree.root), this.match.side));
  private playJob = 0;
  private playSent = 0;
  private playRetry = $state(0);

  connect() {
    const bridge = window.engineBridge;
    bridge?.bar?.watch(m => { this.maximized = m; });
    if (bridge) { // app desktop
      this.post = m => bridge.send(m);
      bridge.open(m => this.receive(m));
      return;
    }
    const ws = new WebSocket(`ws://${location.host}/ws`);
    this.post = m => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
    ws.onmessage = e => this.receive(JSON.parse(e.data) as ServerMsg);
    ws.onclose = () => { this.connected = false; this.reviewing = false; setTimeout(() => this.connect(), 1000); };
  }
  private send(m: ClientMsg) { this.post(m); }

  private receive(m: ServerMsg) {
    switch (m.t) {
      case 'hello':
        this.engines = m.engines; this.threads = m.threads; this.hasAux = !!m.aux; this.auxId = m.aux; this.levels = m.levels;
        // Primo avvio, o il motore scelto non c'è più: si accende il primo disponibile.
        if (!m.engines.some(e => e.available && this.active.includes(e.id))) {
          const first = m.engines.find(e => e.available && !e.human) ?? m.engines.find(e => e.available);
          if (first) this.active = [first.id];
          else if (!this.connected) this.openManager();
        }
        this.connected = true;
        break;
      case 'snap':
        if (m.job === this.job) this.views = { ...this.views, [m.engine]: { ...this.views[m.engine], snap: this.engines.find(e => e.id === m.engine)?.human ? fromForecast(m.snap) : m.snap } };
        break;
      case 'status':
        if (m.job === this.job) this.views = { ...this.views, [m.engine]: { ...this.views[m.engine], status: m.status, caps: m.caps, detail: m.detail } };
        break;
      case 'threat': if (m.job === this.threatJob) this.threat = m; break;
      case 'verify': if (m.job === this.job) this.verdicts = { ...this.verdicts, [m.move]: m }; break;
      case 'human': if (m.job === this.humanJob) this.human = m; break;
      case 'xray': if (m.job === this.xrayJob) this.xray = m; break;
      case 'review':
        if (m.job === this.reviewJob) { this.review = new Map(this.review).set(m.point.ply, m.point); this.reviewTotal = m.total; }
        break;
      case 'review-end':
        if (m.job === this.reviewJob) { this.reviewing = false; if (m.error) this.error = `Analisi della partita interrotta: ${m.error}`; }
        break;
      case 'played': {
        if (m.job !== this.playJob) break;
        if (m.move === null) { this.thinking = false; this.error = m.reason; break; }
        // Una risposta istantanea sembra un riflesso, non una mossa: si aspetta almeno mezzo secondo.
        const move = m.move;
        setTimeout(() => { if (m.job === this.playJob) { const n = addMove(this.node, move); if (n) this.node = n; } }, Math.max(0, 500 - (Date.now() - this.playSent)));
        break;
      }
      case 'mgr': this.manager = m.state; break;
      case 'error': this.error = m.message; break;
    }
  }

  /** Chiamata da un effect: ogni dipendenza letta qui fa ripartire l'analisi. */
  sync() {
    const { node, active, multipv, movetime, running, connected, ended } = this, playing = !!this.match;
    const revs = this.revs;
    if (!connected) return;
    const job = ++this.job;
    this.views = {}; this.verdicts = {}; this.preview = null;
    if (!running || ended || !revs || playing) { this.send({ t: 'stop' }); return; }
    const path = pathTo(node);
    this.send({ t: 'analyse', job, fen: path[0].fen, moves: path.slice(1).map(n => n.uci), engines: [...active], multipv, movetime });
  }
  syncHuman() {
    const path = pathTo(this.node), job = ++this.humanJob;
    this.human = null;
    if (this.connected && this.shown === 'human' && this.levelsKey && !this.ended && !this.match) this.send({ t: 'human', job, fen: path[0].fen, moves: path.slice(1).map(n => n.uci) });
  }
  openManager(at = '') { this.managerAt = at; this.managing = true; this.send({ t: 'mgr-open' }); }
  closeManager() { this.managing = false; this.send({ t: 'mgr-close' }); }
  mgr(m: Extract<ClientMsg, { t: `mgr-${string}` }>) { this.send(m); }
  pickEngine() { window.engineBridge?.pickEngine(); }

  verify(move: string) { this.send({ t: 'verify', job: this.job, fen: this.node.fen, move }); }
  syncThreat() {
    const fen = this.node.fen, job = ++this.threatJob;
    this.threat = null;
    if (this.connected && this.threatOn && !this.ended && !this.match) this.send({ t: 'threat', job, fen });
  }
  syncXray() {
    const fen = this.node.fen, job = ++this.xrayJob;
    this.xray = null;
    if (this.connected && this.xrayOn && !this.ended && !this.match) this.send({ t: 'xray', job, fen });
  }

  play(uci: string) { const n = addMove(this.node, uci); if (n) this.node = n; return !!n; }
  playLine(pv: string[]) {
    let n = this.node;
    for (const u of pv) { const c = addMove(n, u); if (!c) break; n = c; }
    this.node = n;
  }
  go(n: TreeNode | null | undefined) { if (n) this.node = n; }
  first() { this.go(this.tree.root); }
  last() { this.go(mainline(this.node).at(-1)); }
  toggle(id: string) {
    this.active = this.active.includes(id) ? this.active.filter(x => x !== id) : [...this.active, id];
  }
  remove(n: TreeNode) {
    if (!n.parent) return;
    const p = n.parent;
    if (pathTo(this.node).some(x => x.id === n.id)) this.node = p;
    p.children = p.children.filter(c => c.id !== n.id);
  }

  private setTree(t: GameTree) {
    this.stopReview();
    this.review = new Map(); this.reviewLine = [];
    this.tree = t; this.node = this.tree.root; this.error = ''; this.match = null;
  }

  /** Chiamata da un effect: se tocca al computer, gli chiede la mossa; se la partita è finita, lo segna. */
  syncMatch() {
    const g = this.match, node = this.node, last = this.lastNode, connected = this.connected;
    void this.playRetry;
    const job = ++this.playJob;
    this.thinking = false;
    if (!g || g.result || !connected || node.id !== last.id) return;
    const path = pathTo(node), r = outcome(path);
    if (r) { this.finish(r); return; }
    if (node.fen.split(' ')[1] === g.side[0]) return;
    this.thinking = true; this.playSent = Date.now();
    this.send({ t: 'play', job, fen: path[0].fen, moves: path.slice(1).map(n => n.uci), opponent: g.opponent });
  }
  startMatch(o: { opponent: Opponent; label: string; side: Side | 'random'; fen?: string }) {
    const side: Side = o.side === 'random' ? (Math.random() < .5 ? 'white' : 'black') : o.side;
    const headers = new Map([['Event', 'Partita contro il computer'], ['Date', pgnDate()], ['White', side === 'white' ? 'Tu' : o.label], ['Black', side === 'black' ? 'Tu' : o.label]]);
    const start = o.fen ?? INITIAL_FEN;
    this.games = []; this.setTree(newTree(start, headers));
    this.match = { opponent: o.opponent, label: o.label, side, start: this.tree.root.fen, result: null };
    this.orientation = side;
  }
  /** Rivincita: stesso avversario e stessa partenza, colori invertiti. */
  rematch() { const g = this.match; if (g) this.startMatch({ ...g, side: g.side === 'white' ? 'black' : 'white', fen: g.start }); }
  private finish(r: Result) {
    this.match = { ...this.match!, result: r };
    this.tree.headers = new Map(this.tree.headers).set('Result', r.score);
  }
  resign() { if (this.match && !this.match.result) this.finish(resigned(this.match.side)); }
  /** Toglie l'ultima mossa dell'utente e la risposta del computer; vale anche a partita finita. */
  undo() {
    const g = this.match;
    const u = g && lastOwnMove(mainline(this.tree.root), g.side);
    if (!g || !u) return;
    this.remove(u); this.node = u.parent!; this.error = '';
    if (g.result) { this.match = { ...g, result: null }; const h = new Map(this.tree.headers); h.delete('Result'); this.tree.headers = h; }
  }
  retryMatch() { this.error = ''; this.playRetry++; }
  /** Si torna all'analisi con la partita sulla scacchiera. */
  leaveMatch(review = false) {
    this.match = null; this.thinking = false;
    if (review) { this.tab = 'game'; if (this.hasAux) this.startReview(400_000); }
  }
  reset() { this.games = []; this.setTree(newTree()); }

  /** Accetta indifferentemente FEN o PGN. */
  load(text: string): boolean {
    const t = text.trim();
    if (!t) return false;
    if (/^[\w/]+ [wb]( |$)/.test(t) && !t.includes('\n')) {
      try { const tree = newTree(t); this.games = []; this.setTree(tree); return true; }
      catch { this.error = 'FEN non valida: controlla la posizione.'; return false; }
    }
    const games = readPgn(t);
    if (!games.length) { this.error = 'Non riconosco né una FEN né un PGN in questo testo.'; return false; }
    const open = (i: number) => {
      try { this.setTree(treeFromPgn(games[i], reactive)); return true; }
      catch { this.error = 'La posizione iniziale di questa partita non è valida.'; return false; }
    };
    const h = (i: number, k: string) => games[i].headers.get(k) ?? '?';
    this.games = games.length < 2 ? [] : games.map((g, i) => ({ label: `${i + 1}. ${h(i, 'White')} – ${h(i, 'Black')} ${g.headers.get('Result') ?? ''}`, load: () => open(i) }));
    return open(0);
  }

  startReview(nodes: number) {
    const line = mainline(this.tree.root);
    if (line.length < 2) return;
    this.reviewJob++;
    this.review = new Map(); this.reviewTotal = line.length; this.reviewing = true;
    this.reviewLine = line.map(n => ({ id: n.id, uci: n.uci }));
    this.send({ t: 'review', job: this.reviewJob, fen: line[0].fen, moves: line.slice(1).map(n => n.uci), nodes });
  }
  stopReview() { this.reviewing = false; this.send({ t: 'review-stop' }); }

  persist() {
    const data = { active: this.active, multipv: this.multipv, movetime: this.movetime, threatOn: this.threatOn, tab: this.tab, pgn: toPgn(this.tree), match: this.match };
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* spazio esaurito: pazienza */ }
  }
  restore() { if (saved.pgn && this.load(saved.pgn)) { this.last(); this.match = saved.match ?? null; } this.error = ''; }
}
export const s = new Session();
