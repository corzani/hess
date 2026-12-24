import { defined, isNonEmpty } from '../../shared/fp.ts';
import type { ClientMsg, EngineInfo, EngineStatus, ManagerState, ManagerTask, Opponent, ReviewPoint, Score, ServerMsg, Snapshot } from '../../shared/types.ts';
import { fromForecast } from '../../shared/score.ts';
import { chess } from '../../shared/games/chess.ts';
import { gameDef, isGame, rulesFor, variantOf, type GameId } from '../../shared/games/index.ts';
import type { GameRecord } from '../../shared/games/types.ts';
import { addMove, mainline, nameOf, newTree, pathTo, treeFromRecord, writeTree, type GameTree, type TreeNode } from './tree.ts';
import { lastOwnMove, outcome, pgnDate, resigned, verdict, type Match, type Result, type Side } from './play.ts';
import { archive, mistakesOf, parsePlayed, type Played } from './profile.ts';
import { moveJa } from '../../shared/games/kif.ts';
import { gameAt, MAX_PLIES, totalGames, type DuelGame, type DuelSetup } from './duel.ts';
import { openingOfLine } from '../../shared/openings.ts';
import { hintView, type HintLevel, type HintView } from './hint.ts';
import { getLang, t, tx } from '../../shared/i18n.ts';
import { store } from './store.ts';
import { DEFAULT_PIECES, parsePieces, type PieceChoice } from './pieceSets.ts';
import { flagged, goTimes, newClock, onLine, parseClock, remaining, saveClock, tcHeader, timeout, type Clock, type TimeControl } from './clock.ts';
import { untrack } from 'svelte';
import { addExercises, addRepertoire, allOf, answered, dayOf, dueOf, fromGame, fromRepertoire, mySide, parseExercises, removeRepertoire, verdictOf, type Exercise } from './exercises.ts';
import { judgeGame, type Judged } from './insight.ts';

import type {} from './bridge.ts';

export interface EngineView { status: EngineStatus; snap?: Snapshot; caps?: { multipv: boolean; wdl: boolean }; detail?: string }
type Threat = Extract<ServerMsg, { t: 'threat' }>;
export type Verdict = Extract<ServerMsg, { t: 'verify' }>;
type Xray = Extract<ServerMsg, { t: 'xray' }>;
type Human = Extract<ServerMsg, { t: 'human' }>;

/** Saved data of each game and variant; standard chess keeps the old key. */
const keyOf = (g: GameId, v: string | null) => {
  const base = g === 'chess' ? 'chess-gui' : `chess-gui-${g}`;
  return v && v !== variantOf(g)!.id ? `${base}-${v}` : base;
};
const read = (k: string) => { try { return JSON.parse(store.get(k) ?? '{}'); } catch { return {}; } };
/** the last game chosen, offered on reopening */
const LAST = 'chess-gui-game';
/** the chosen piece sets, the same for every game */
const PIECES = 'chess-gui-pieces';
/** the exercises made from one's own mistakes, of every game */
const EXERCISES = 'chess-gui-exercises';
/** The games played against the computer, for the profile. */
const PLAYED = 'chess-gui-played';

/** Where an exercise is at: waiting for a move, checking it, answered, or the solution shown. */
export type PracticeStep =
  | { k: 'try' } | { k: 'checking'; move: string }
  | { k: 'right'; move: string; good: boolean } | { k: 'wrong'; move: string; reply: string[] }
  | { k: 'shown' };
/** A round of exercises: those due today (or, with none due, all of them: extra). tried: the first answer counted. */
export interface Practice { queue: Exercise[]; at: number; right: number; extra: boolean; tried: boolean; step: PracticeStep; /** the board's side before, given back at the end */ was: Side }
export const lastGame = (): GameId => { const g = store.get(LAST); return isGame(g) ? g : 'chess'; };
/** the last variant chosen for a game */
const lastKey = (g: GameId) => `chess-gui-variant-${g}`;
export const lastVariant = (g: GameId): string | null => variantOf(g, store.get(lastKey(g)))?.id ?? null;

const reactive = (t: GameTree) => { const r = $state(t); return r; };

export type Tab = 'human' | 'compare' | 'time' | 'game' | 'book';
class Session {
  connected = $state(false);
  managing = $state(false);
  manager = $state.raw<ManagerState | null>(null);
  /** engines updating by themselves at startup: the start screen shows them before the game picker */
  startup = $state.raw<ManagerTask[]>([]);
  /** all installed engines, of every game */
  allEngines = $state.raw<EngineInfo[]>([]);
  threads = $state(0);
  /** for each game, the engine for quick queries */
  auxes = $state.raw<Partial<Record<GameId, string>>>({});
  levels = $state.raw<number[]>([]);
  /** pieces covered by the installed tablebases (0 = none) */
  tb = $state(0);
  /** page to show when opening the manager */
  managerAt = $state('');
  error = $state('');

  /** the open game; null = start page */
  game = $state<GameId | null>(null);
  tree = $state<GameTree>(newTree(chess));
  rules = $derived(rulesFor(this.tree.game));
  /** the engines of the open game */
  engines = $derived(this.allEngines.filter(e => e.game === this.tree.game));
  /** there is an engine for quick queries (cross-check, threat, review) for this game */
  auxId = $derived(this.auxes[this.tree.game] ?? null);
  hasAux = $derived(!!this.auxId && this.engines.some(e => e.id === this.auxId));
  def = $derived(gameDef(this.tree.game));
  /** the open variant (null if the game has none) */
  variant = $state<string | null>(null);
  vdef = $derived(this.game ? variantOf(this.game, this.variant) : null);
  /** position of a new game: the variant's (Fischer Random: a random one) or the game's */
  private fresh() { return this.vdef?.start?.() ?? this.rules.start; }
  node = $state<TreeNode>(this.tree.root);
  games = $state.raw<{ label: string; load: () => void }[]>([]);
  orientation = $state<'white' | 'black'>('white');

  running = $state(true);
  active = $state<string[]>(['stockfish']);
  multipv = $state<number>(3);
  movetime = $state<number | null>(30000);
  views = $state.raw<Record<string, EngineView>>({});

  threatOn = $state<boolean>(false);
  /** shogi: moves in Japanese notation (７六歩) instead of Western */
  japanese = $state<boolean>(false);
  /** old and Asian chess: Western pieces instead of the game's traditional set */
  western = $state<boolean>(false);
  /** the piece sets chosen for chess pieces and for xiangqi */
  pieces = $state<PieceChoice>(DEFAULT_PIECES);
  setPieces(p: Partial<PieceChoice>) { this.pieces = { ...this.pieces, ...p }; store.set(PIECES, JSON.stringify(this.pieces)); }
  /** A move for people: in shogi, Japanese if chosen (needs the position before and the move before it, for 同). */
  moveText(fenBefore: string, uci: string, san: string, prev = ''): string {
    return this.japanese && this.game === 'shogi' ? moveJa(fenBefore, uci, prev) : this.rules.show(san);
  }
  xrayOn = $state(false);
  /** tab open at the bottom right; null = the app decides */
  tab = $state<Tab | null>(null);
  /** opening names and theory: standard chess (Fischer Random has other starts) */
  hasBook = $derived(this.game === 'chess' && this.variant !== '960');
  shown = $derived<Tab>(this.tab && (this.tab !== 'book' || this.hasBook) ? this.tab : this.levels.length && this.def.maia ? 'human' : 'time');
  human = $state.raw<Human | null>(null);
  threat = $state.raw<Threat | null>(null);
  xray = $state.raw<Xray | null>(null);
  /** cross-check of the moves proposed by the lead engine, per move */
  verdicts = $state.raw<Record<string, Verdict>>({});

  preview = $state.raw<{ fen: string; uci: string } | null>(null);

  review = $state.raw<Map<number, ReviewPoint>>(new Map());
  reviewTotal = $state(0);
  reviewing = $state(false);
  /** ids of the nodes of the analysed line, in point order */
  reviewLine = $state.raw<{ id: number; uci: string }[]>([]);

  ended = $derived(!!this.rules.ending(this.node.fen));
  /** the engine leading arrows, bar and comments: the first active one in the fixed order */
  primary = $derived.by(() => { const on = this.engines.filter(e => this.active.includes(e.id) && e.available); return (on.find(e => !e.human) ?? on[0])?.id; });

  /** identity of the running engines: if one is updated, the analysis restarts */
  private revs = $derived(this.engines.filter(e => this.active.includes(e.id) && e.available).map(e => e.id + e.rev).join('|'));

  private post: (m: ClientMsg) => void = () => {};
  private job = 0;
  private reviewJob = 0;
  private threatJob = 0;
  private xrayJob = 0;
  private humanJob = 0;
  private levelsKey = $derived(this.levels.join());

  maximized = $state(false);

  /** game against the computer in progress (or just finished); null = analysis */
  match = $state.raw<Match | null>(null);
  /** the computer is choosing its move */
  thinking = $state(false);
  /** the last position of the game */
  lastNode = $derived(mainline(this.tree.root).at(-1)!);
  myTurn = $derived(!!this.match && !this.match.result && !this.thinking && this.node.id === this.lastNode.id && this.rules.turn(this.node.fen) === this.match.side);
  canUndo = $derived(!!this.match && !!lastOwnMove(this.rules, mainline(this.tree.root), this.match.side));
  /** the clock of the game against the computer; null = played without */
  clock = $state.raw<Clock | null>(null);
  /** the time, refreshed while the clock runs */
  now = $state(Date.now());
  /** when the game with the clock ended: from then the clocks stand still */
  private clockEnd = 0;
  private savedAt = 0;
  /** the moves of the game, in order */
  private line = $derived(mainline(this.tree.root).slice(1).map(n => n.uci));
  clockRunning = $derived(!!this.match && !this.match.result && !!this.clock && !!this.game);
  /** each side's time, as shown */
  clocks = $derived(this.match && this.clock ? remaining(this.clock, this.line, this.rules.turn(this.tree.root.fen), this.match.result ? this.clockEnd : this.now) : null);
  /** the exercises from one's own mistakes, of every game */
  exercises = $state.raw<Exercise[]>(parseExercises(read(EXERCISES)));
  /** Your games against the computer (all games), most recent first. */
  played = $state.raw<Played[]>(parsePlayed(read(PLAYED)));
  /** The archived game whose review is running: its mistakes go to the profile when it ends. */
  private reviewFor: { id: string; side: Side } | null = null;
  /** a round of exercises in progress; null = not practising */
  practice = $state.raw<Practice | null>(null);
  /** the exercises of this game and variant, and those due today */
  myExercises = $derived(this.game ? allOf(this.exercises, this.game, this.variant) : []);
  /** Positions of your repertoire, per side (this game and variant). */
  repertoire = $derived({ white: this.myExercises.filter(e => e.kind === 'repertoire' && e.side === 'white').length, black: this.myExercises.filter(e => e.kind === 'repertoire' && e.side === 'black').length });
  dueToday = $derived(this.game ? dueOf(this.exercises, this.game, this.variant, dayOf(Date.now())).length : 0);
  /** Checking a move: negative numbers, so that they never meet the analysis's jobs (which also use "verify"). */
  private checkJob = 0;
  /** The hint for the position of the game against the computer: how far it has gone, and the engine's line once it arrives. */
  hint = $state.raw<{ node: number; level: HintLevel; job: number; pv: string[] | null; score: Score | null; reason: string } | null>(null);
  /** Numbers of their own, far below the exercises' ones. */
  private hintJob = -1_000_000_000;
  /** bumped when the game goes back: the board forgets a move made in advance */
  premoveReset = $state(0);
  private playJob = 0;
  private playSent = 0;
  private playRetry = $state(0);

  connect() {
    const bridge = window.engineBridge;
    bridge?.bar?.watch(m => { this.maximized = m; });
    if (bridge) { // desktop app
      this.post = m => bridge.send(m);
      bridge.open(m => this.receive(m));
      return;
    }
    const ws = new WebSocket(`ws://${location.host}/ws?lang=${getLang()}`);
    this.post = m => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
    ws.onmessage = e => this.receive(JSON.parse(e.data) as ServerMsg);
    ws.onclose = () => { this.connected = false; this.reviewing = false; setTimeout(() => this.connect(), 1000); };
  }
  private send(m: ClientMsg) { this.post(m); }

  private receive(m: ServerMsg) {
    switch (m.t) {
      case 'hello':
        this.allEngines = m.engines; this.threads = m.threads; this.auxes = m.aux; this.levels = m.levels; this.tb = m.tb;
        // Before a game is chosen it is unknown which engines are needed: choose() sees to it.
        if (this.game && !this.fixActive() && !this.connected && !this.installedAny) this.openManager();
        this.connected = true;
        break;
      case 'snap':
        // A line can arrive before the status: the engine is searching.
        if (m.job === this.job) this.views = { ...this.views, [m.engine]: { status: 'searching', ...this.views[m.engine], snap: this.engines.find(e => e.id === m.engine)?.human ? fromForecast(m.snap) : m.snap } };
        break;
      case 'status':
        if (m.job === this.job) { const snap = this.views[m.engine]?.snap; this.views = { ...this.views, [m.engine]: { status: m.status, ...defined({ snap, caps: m.caps, detail: m.detail }) } }; }
        break;
      case 'threat': if (m.job === this.threatJob) this.threat = m; break;
      case 'verify':
        if (m.job === this.job) this.verdicts = { ...this.verdicts, [m.move]: m };
        else if (m.job === this.checkJob) this.checked(m.move, m.score, m.reply);
        break;
      case 'hint':
        if (this.hint?.job === m.job) this.hint = m.pv ? { ...this.hint, pv: m.pv, score: m.score } : { ...this.hint, reason: m.reason };
        break;
      case 'human': if (m.job === this.humanJob) this.human = m; break;
      case 'xray': if (m.job === this.xrayJob) this.xray = m; break;
      case 'review':
        if (m.job === this.reviewJob) { this.review = new Map(this.review).set(m.point.ply, m.point); this.reviewTotal = m.total; }
        break;
      case 'review-end':
        if (m.job === this.reviewJob) {
          this.reviewing = false;
          if (m.error) this.error = t('GAME_ANALYSIS_INTERRUPTED_ERROR', { error: m.error });
          else this.reviewed();
        }
        break;
      case 'played': {
        if (this.duel && m.job === this.duelJob) { this.duelPlayed(m.move, m.move === null ? m.reason : ''); break; }
        if (m.job !== this.playJob) break;
        if (m.move === null) { this.thinking = false; this.error = m.reason; break; }
        // An instant answer looks like a reflex, not a move: wait at least half a second.
        const move = m.move;
        setTimeout(() => { if (m.job === this.playJob) { const n = addMove(this.rules, this.node, move); if (n) this.node = n; } }, Math.max(0, 500 - (Date.now() - this.playSent)));
        break;
      }
      case 'mgr': this.manager = m.state; break;
      case 'startup': this.startup = m.tasks; break;
      case 'error': this.error = m.message; break;
    }
  }

  /** First start, or the chosen engine is gone: the first available one is switched on. false = no engine. */
  private get installedAny() { return this.allEngines.some(e => e.available); }
  private fixActive() {
    const all = this.engines;
    if (all.some(e => e.available && this.active.includes(e.id))) return true;
    const first = all.find(e => e.available && !e.human) ?? all.find(e => e.available);
    if (first) this.active = [first.id];
    return !!first;
  }

  /** Called from an effect: every dependency read here restarts the analysis. */
  sync() {
    const { node, active, multipv, movetime, running, connected, ended } = this, playing = !!this.match || !!this.practice || !!this.duel, closed = !this.game;
    const revs = this.revs;
    if (!connected) return;
    const job = ++this.job;
    this.views = {}; this.verdicts = {}; this.preview = null;
    if (!running || ended || !revs || playing || closed) { this.send({ t: 'stop' }); return; }
    const path = pathTo(node);
    this.send({ t: 'analyse', job, fen: path[0].fen, moves: path.slice(1).map(n => n.uci), engines: [...active], multipv, movetime, game: this.tree.game });
  }
  syncHuman() {
    const path = pathTo(this.node), job = ++this.humanJob;
    this.human = null;
    if (this.connected && this.game && this.def.maia && this.shown === 'human' && this.levelsKey && !this.ended && !this.match && !this.duel) this.send({ t: 'human', job, fen: path[0].fen, moves: path.slice(1).map(n => n.uci) });
  }
  openManager(at = '') { this.managerAt = at; this.managing = true; this.send({ t: 'mgr-open' }); }
  closeManager() { this.managing = false; this.send({ t: 'mgr-close' }); }
  mgr(m: Extract<ClientMsg, { t: `mgr-${string}` }>) { this.send(m); }
  pickEngine() { window.engineBridge?.pickEngine(); }

  verify(move: string) { this.send({ t: 'verify', job: this.job, fen: this.node.fen, move, game: this.tree.game }); }
  syncThreat() {
    const fen = this.node.fen, job = ++this.threatJob;
    this.threat = null;
    if (this.connected && this.game && this.threatOn && !this.ended && !this.match && !this.duel) this.send({ t: 'threat', job, fen, game: this.tree.game });
  }
  syncXray() {
    const fen = this.node.fen, job = ++this.xrayJob;
    this.xray = null;
    if (this.connected && this.game && this.def.worth && this.xrayOn && !this.ended && !this.match && !this.duel) this.send({ t: 'xray', job, fen });
  }

  play(uci: string) { const n = addMove(this.rules, this.node, uci); if (n) this.node = n; return !!n; }
  playLine(pv: string[]) {
    let n = this.node;
    for (const u of pv) { const c = addMove(this.rules, n, u); if (!c) break; n = c; }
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
    this.tree = t; this.node = this.tree.root; this.error = ''; this.match = null; this.clock = null;
  }

  /** Called from an effect: if it is the computer's turn, asks for its move; if the game is over, records it. */
  syncMatch() {
    const g = this.match, node = this.node, last = this.lastNode, connected = this.connected;
    void this.playRetry;
    const job = ++this.playJob;
    this.thinking = false;
    // The clock follows the line: a move more is timed, a move taken back is forgotten.
    const line = this.line, first = this.rules.turn(this.tree.root.fen);
    const c = untrack(() => this.clock), timed = g && !g.result && c ? onLine(c, line, first, Date.now()) : c;
    if (timed !== c) untrack(() => { this.clock = timed; });
    if (!g || g.result || !connected || !this.game || node.id !== last.id) return;
    const path = pathTo(node), r = outcome(this.rules, path);
    if (r) { this.finish(r); return; }
    if (this.rules.turn(node.fen) === g.side) return;
    this.thinking = true; this.playSent = Date.now();
    this.send({ t: 'play', job, fen: path[0].fen, moves: path.slice(1).map(n => n.uci), opponent: g.opponent, game: this.tree.game, ...(timed ? { clock: goTimes(timed, line, first, Date.now()) } : {}) });
  }
  /** Called often while the clock runs: the time shown moves on, and whoever reaches zero loses. */
  tick() {
    const g = this.match, c = this.clock;
    this.now = Date.now();
    if (!g || g.result || !c) return;
    const out = flagged(c, this.line, this.rules.turn(this.tree.root.fen), this.now);
    if (out) this.finish(timeout(this.rules, this.lastNode.fen, out));
    // The time spent on the move in progress is saved every few seconds, so that closing the app does not lose it.
    else if (this.now - this.savedAt > 2000) this.persist();
  }
  startMatch(o: { opponent: Opponent; label: string; side: Side | 'random'; fen?: string; tc?: TimeControl | null }) {
    const side: Side = o.side === 'random' ? (Math.random() < .5 ? 'white' : 'black') : o.side;
    const headers = new Map([['Event', t('GAME_AGAINST_COMPUTER')], ['Date', pgnDate()], ['White', side === 'white' ? t('YOU') : o.label], ['Black', side === 'black' ? t('YOU') : o.label]]);
    if (o.tc) headers.set('TimeControl', tcHeader(o.tc));
    if (o.tc?.byo) headers.set('Byoyomi', String(o.tc.byo));
    this.games = []; this.setTree(newTree(this.rules, o.fen ?? this.fresh(), headers));
    this.clock = o.tc ? newClock(o.tc, Date.now()) : null;
    this.match = { opponent: o.opponent, label: o.label, side, start: this.tree.root.fen, result: null, id: Date.now().toString(36) };
    this.orientation = side;
  }
  /** Rematch: same opponent and same start, colours swapped. */
  rematch() { const g = this.match; if (g) this.startMatch({ ...g, side: g.side === 'white' ? 'black' : 'white', fen: g.start, tc: this.clock?.tc ?? null }); }
  private finish(r: Result) {
    this.clockEnd = Date.now();
    const g = this.match;
    if (!g) return;
    this.match = { ...g, result: r };
    this.tree.headers = new Map(this.tree.headers).set('Result', r.score);
    this.archiveGame({ ...g, result: r });
  }
  /** The game just finished goes into the profile (the same game, taken back and finished again, replaces itself). */
  private archiveGame(g: Match & { result: Result }) {
    if (!g.id || !this.game) return;
    const line = mainline(this.tree.root), o = g.opponent;
    const opening = this.game === 'chess' && this.variant === 'standard' ? openingOfLine(line.map(n => n.fen)).opening?.name ?? null : null;
    const entry: Played = {
      id: g.id, when: Date.now(), game: this.game, variant: this.variant, opponent: g.label, elo: o.kind === 'maia' ? o.elo : o.elo ?? null,
      side: g.side, outcome: verdict(g.result, g.side), moves: Math.ceil((line.length - 1) / 2), hints: g.hints ?? 0, opening, pgn: writeTree(this.tree), mistakes: null,
    };
    this.savePlayed(archive(this.played, entry));
  }
  private savePlayed(list: Played[]) { this.played = list; store.set(PLAYED, JSON.stringify(list)); }
  /** Forgets every game of the profile of this game (the other games keep theirs). */
  clearPlayed() { this.savePlayed(this.played.filter(g => g.game !== this.game)); }
  /** Opens a game of the profile in the analysis. */
  openPlayed(id: string) { const g = this.played.find(x => x.id === id); if (g && !this.match && !this.practice && !this.duel) { this.load(g.pgn); this.last(); } }
  resign() { if (this.match && !this.match.result) this.finish(resigned(this.match.side)); }
  /** Takes back the user's last move and the computer's reply; also works when the game is over. */
  undo() {
    const g = this.match;
    const u = g && lastOwnMove(this.rules, mainline(this.tree.root), g.side);
    if (!g || !u) return;
    this.premoveReset++;
    this.remove(u); this.node = u.parent!; this.error = '';
    if (g.result) { this.match = { ...g, result: null }; const h = new Map(this.tree.headers); h.delete('Result'); this.tree.headers = h; }
  }
  /** The review of a game of the profile has ended: its mistakes, by phase, go with it. */
  private reviewed() {
    const f = this.reviewFor;
    this.reviewFor = null;
    if (!f || !this.played.some(g => g.id === f.id)) return;
    const line = mainline(this.tree.root), judged = judgeGame(this.review, this.reviewLine, this.tree.root.ply).moves;
    const moves = judged.flatMap(j => { const before = line[j.ply - 1]; return before ? [{ ply: this.tree.root.ply + j.ply, glyph: j.glyph, fen: before.fen, side: this.rules.turn(before.fen) }] : []; });
    const mistakes = mistakesOf(moves, f.side, this.tree.game === 'chess');
    this.savePlayed(this.played.map(g => (g.id === f.id ? { ...g, mistakes } : g)));
  }
  retryMatch() { this.error = ''; this.playRetry++; }
  /**
   * A match between two engines: the games are played one after the other on the board, with the analysis stopped.
   * was: the game that was on the board, given back at the end.
   */
  duel = $state.raw<{ setup: DuelSetup; done: DuelGame[]; at: number; was: GameTree; over: boolean; error: string } | null>(null);
  /** jobs of their own, far from those of the game against the computer */
  private duelJob = -2e9;
  startDuel(setup: DuelSetup) {
    if (!this.game || this.match || this.practice) return;
    this.stopReview();
    this.duel = { setup, done: [], at: 0, was: this.tree, over: false, error: '' };
    this.duelGame(0);
  }
  /** Game i of the match: its opening on the board, then the engines play. */
  private duelGame(i: number) {
    const d = this.duel;
    if (!d) return;
    const { white, black, opening } = gameAt(d.setup, i), names = d.setup.labels;
    const headers = new Map([['Event', t('ENGINE_MATCH')], ['Date', pgnDate()], ['Round', String(i + 1)], ['White', names[white] ?? '?'], ['Black', names[black] ?? '?']]);
    if (opening.name) headers.set('Opening', opening.name);
    const tree = newTree(this.rules, this.fresh(), headers);
    let n = tree.root;
    for (const u of opening.moves) { const c = addMove(this.rules, n, u); if (!c) break; n = c; }
    this.games = []; this.setTree(tree); this.node = n;
    this.duel = { ...d, at: i };
    this.duelMove();
  }
  /** The next move, or the end of the game. */
  private duelMove() {
    const d = this.duel;
    if (!d || d.over || !this.game) return;
    const path = pathTo(this.lastNode), r = outcome(this.rules, path);
    const plies = path.length - 1;
    if (r || plies >= MAX_PLIES) {
      const res = r ?? { score: '1/2-1/2' as const, why: 'DRAWN_BY_LENGTH' };
      this.tree.headers = new Map(this.tree.headers).set('Result', res.score);
      const { white, black, opening } = gameAt(d.setup, d.at);
      const done = [...d.done, { white, black, score: res.score, why: res.why, plies, opening: opening.name, pgn: writeTree(this.tree) }];
      const next = d.at + 1, all = totalGames(d.setup);
      this.duel = { ...d, done, over: next >= all };
      if (next < all) setTimeout(() => { if (this.duel?.done === done) this.duelGame(next); }, 600);
      return;
    }
    // Each player keeps its own engine process (its seat) for the whole match.
    const { white, black } = gameAt(d.setup, d.at), seat = this.rules.turn(this.lastNode.fen) === 'white' ? white : black, who = d.setup.players[seat];
    if (!who) return;
    this.send({ t: 'play', job: ++this.duelJob, fen: path[0].fen, moves: path.slice(1).map(n => n.uci), opponent: who, game: this.tree.game, seat, movetime: d.setup.movetime });
  }
  private duelPlayed(move: string | null, reason: string) {
    const d = this.duel;
    if (!d || d.over) return;
    if (move === null) { this.duel = { ...d, over: true, error: reason }; return; }
    const n = addMove(this.rules, this.lastNode, move);
    if (!n) { this.duel = { ...d, over: true, error: t('IT_PROPOSED_ILLEGAL_MOVE_MOVE', { move }) }; return; }
    const follow = this.node.id === this.lastNode.id || this.node.id === n.parent?.id;
    if (follow) this.node = n;
    this.duelMove();
  }
  /** Stops the match where it is: the game in progress is not counted. */
  stopDuel() { const d = this.duel; if (d && !d.over) { this.duelJob++; this.duel = { ...d, over: true }; } }
  /** Back to analysis, with the game that was on the board before the match. */
  leaveDuel() {
    const d = this.duel;
    if (!d) return;
    this.duelJob++;
    this.duel = null;
    this.setTree(d.was); this.last();
  }
  /** All the games of the match, as one PGN text. */
  get duelPgn() { return this.duel?.done.map(g => g.pgn).join('\n') ?? ''; }

  /** One more step of the hint for the position of the game: the first asks the engine, the next ones show more of its answer. */
  askHint() {
    const g = this.match, node = this.lastNode, h = this.hint;
    if (!g || g.result || !this.myTurn || !this.hasAux || this.node.id !== node.id) return;
    if (h?.node === node.id) { if (h.pv && h.level < 3) this.hint = { ...h, level: h.level === 1 ? 2 : 3 }; return; }
    this.hint = { node: node.id, level: 1, job: --this.hintJob, pv: null, score: null, reason: '' };
    this.match = { ...g, hints: (g.hints ?? 0) + 1 };
    this.send({ t: 'hint', job: this.hintJob, fen: node.fen, game: this.tree.game });
  }
  /** The hint in force: only for the position it was asked for. */
  get hintHere() { const h = this.hint; return h && this.match && h.node === this.lastNode.id && this.node.id === h.node ? h : null; }
  /** What the hint says and shows, at the step reached. */
  get hintShown(): HintView | null {
    const h = this.hintHere, fen = this.lastNode.fen;
    return h?.pv && h.score ? hintView(this.rules, this.tree.game === 'chess', fen, h.pv, h.score, h.level, u => nameOf(this.rules, fen, u)) : null;
  }
  /** Back to analysis with the game on the board. */
  leaveMatch(review = false) {
    const g = this.match;
    this.reviewFor = review && g?.result && g.id ? { id: g.id, side: g.side } : null;
    this.match = null; this.thinking = false;
    if (review) { this.tab = 'game'; if (this.hasAux) this.startReview(400_000); }
  }
  /** New game, from the variant's starting position or from the given one. */
  reset(fen = this.fresh()) { this.games = []; this.setTree(newTree(this.rules, fen)); }

  /** Accepts either FEN or PGN. */
  load(text: string): boolean {
    const body = text.trim();
    if (!body) return false;
    const r = this.rules;
    if (r.isFen(body)) {
      try { const tree = newTree(r, body); this.games = []; this.setTree(tree); return true; }
      catch { this.error = t('INVALID_FEN_CHECK_POSITION'); return false; }
    }
    // A FEN, but of another game (e.g. chess while playing xiangqi).
    if (/^[\w/]+ [wb]( |$)/.test(body) && !body.includes('\n')) { this.error = t('THIS_IS_NOT_GAME_POSITION', { game: tx(this.def.name) }); return false; }
    const games = r.readGames(body);
    if (!isNonEmpty(games)) { this.error = t('I_RECOGNISE_NEITHER_FEN_NOR'); return false; }
    const open = (g: GameRecord) => {
      try { this.setTree(treeFromRecord(r, g, reactive)); return true; }
      catch { this.error = t('STARTING_POSITION_OF_THIS_GAME'); return false; }
    };
    const h = (g: GameRecord, k: string) => g.headers.get(k) ?? '?';
    this.games = games.length < 2 ? [] : games.map((g, i) => ({ label: `${i + 1}. ${h(g, 'White')} – ${h(g, 'Black')} ${g.headers.get('Result') ?? ''}`, load: () => open(g) }));
    return open(games[0]);
  }

  startReview(nodes: number) {
    const line = mainline(this.tree.root);
    if (line.length < 2) return;
    this.reviewJob++;
    this.review = new Map(); this.reviewTotal = line.length; this.reviewing = true;
    this.reviewLine = line.map(n => ({ id: n.id, uci: n.uci }));
    this.send({ t: 'review', job: this.reviewJob, fen: line[0].fen, moves: line.slice(1).map(n => n.uci), nodes, game: this.tree.game });
  }
  stopReview() { this.reviewing = false; this.send({ t: 'review-stop' }); }

  persist() {
    const g = this.game;
    if (!g) return;
    const c = this.clock;
    this.savedAt = Date.now();
    const data = { active: this.active, multipv: this.multipv, movetime: this.movetime, threatOn: this.threatOn, japanese: this.japanese, western: this.western, tab: this.tab, pgn: writeTree(this.duel?.was ?? this.tree), match: this.match, clock: c && saveClock(c, this.match?.result ? this.clockEnd : this.savedAt) };
    store.set(keyOf(g, this.variant), JSON.stringify(data));
  }
  /**
   * Opens a game (and one of its variants) with its preferences and the game left last time.
   * `from`: the game is a variant of another (chess's crazyhouse): that is offered at start.
   */
  choose(g: GameId, v?: string, from?: { family: GameId; variant: string }) {
    const variant = variantOf(g, v)?.id ?? null, saved = read(keyOf(g, variant));
    store.set(LAST, g);
    if (variant) store.set(lastKey(g), variant);
    if (from) store.set(lastKey(from.family), from.variant);
    this.variant = variant; this.practice = null;
    // Read here, not at startup: in the app the saved data (page.json) is put back only after the page has started.
    this.exercises = parseExercises(read(EXERCISES));
    this.played = parsePlayed(read(PLAYED));
    this.pieces = parsePieces(store.get(PIECES));
    this.active = saved.active ?? ['stockfish']; this.multipv = saved.multipv ?? 3;
    this.movetime = saved.movetime === undefined ? 30000 : saved.movetime;
    this.threatOn = saved.threatOn ?? false; this.japanese = saved.japanese ?? false; this.western = saved.western ?? false; this.tab = saved.tab ?? null; this.xrayOn = false;
    this.games = []; this.setTree(newTree(rulesFor(g), variantOf(g, variant)?.start?.()));
    if (saved.pgn && this.load(saved.pgn)) { this.last(); this.match = saved.match ?? null; this.clock = parseClock(saved.clock, Date.now()); this.clockEnd = this.now = Date.now(); }
    this.orientation = this.match?.side ?? 'white';
    this.error = '';
    // The first time, with no engine installed, the manager opens.
    if (!this.fixActive() && this.connected && !this.installedAny) this.openManager();
    this.game = g;
  }
  /** Back to the game picker: the engines stop. */
  leave() { this.stopReview(); this.leavePractice(); this.leaveDuel(); this.game = null; this.thinking = false; }

  private saveExercises(list: Exercise[]) { this.exercises = list; store.set(EXERCISES, JSON.stringify(list)); }
  /** The side of "You" in this game (a game against the computer), if any. */
  get mySide() { return mySide(this.tree.headers, [t('YOU'), 'You', 'Tu']); }
  /** Exercises from one side's mistakes in the reviewed game. How many are new (those already there stay). */
  /** The line from the start to the position on the board goes into your repertoire as `side`: returns the positions new or changed. */
  addToRepertoire(side: Side): number {
    const g = this.game;
    if (!g) return 0;
    const line = pathTo(this.node), name = openingOfLine(line.map(n => n.fen)).opening?.name ?? '';
    const r = addRepertoire(this.exercises, fromRepertoire({ line, side, turn: f => this.rules.turn(f), game: g, variant: this.variant, from: name, today: dayOf(Date.now()) }));
    this.saveExercises(r.list);
    return r.added;
  }
  /** The positions of the line on the board leave your repertoire. */
  removeFromRepertoire() { this.saveExercises(removeRepertoire(this.exercises, pathTo(this.node).map(n => n.fen))); }
  /** The position on the board is in your repertoire (as either side). */
  get inRepertoire() { const f = this.node.fen; return this.myExercises.some(e => e.kind === 'repertoire' && e.fen === f); }
  /** Some position of the line on the board is in your repertoire. */
  get lineInRepertoire() { const on = new Set(pathTo(this.node).map(n => n.fen)); return this.myExercises.some(e => e.kind === 'repertoire' && on.has(e.fen)); }
  makeExercises(judged: Judged[], side: Side): number {
    // The review's plies are those of the main line: it can only grow afterwards (moves are added, never replaced),
    // and loading another game clears the review.
    const g = this.game, line = mainline(this.tree.root);
    if (!g) return 0;
    const h = this.tree.headers;
    const who = [h.get('White'), h.get('Black')].every(x => x && x !== '?') ? `${h.get('White')} – ${h.get('Black')}` : '';
    const from = [who, h.get('Date')?.replace(/\.\?\?/g, '')].filter(x => x && x !== '????').join(', ');
    const more = fromGame({ judged, line, points: this.review, side, turn: f => this.rules.turn(f), game: g, variant: this.variant, from, today: dayOf(Date.now()) });
    const r = addExercises(this.exercises, more);
    this.saveExercises(r.list);
    return r.added;
  }
  /** Starts a round: the exercises due today, or all of them if none is due. */
  startPractice() {
    const g = this.game;
    if (!g) return;
    const due = dueOf(this.exercises, g, this.variant, dayOf(Date.now())), queue = due.length ? due : allOf(this.exercises, g, this.variant);
    if (!queue.length) return;
    this.stopReview();
    this.practice = { queue, at: 0, right: 0, extra: !due.length, tried: false, step: { k: 'try' }, was: this.orientation };
    this.orientation = queue[0]?.side ?? this.orientation;
  }
  leavePractice() { const p = this.practice; if (p) this.orientation = p.was; this.practice = null; }
  /** the exercise on the board */
  get exercise(): Exercise | undefined { const p = this.practice; return p?.queue[p.at]; }
  /** The move tried on the board. */
  tryMove(move: string) {
    const p = this.practice, e = this.exercise;
    if (!p || !e || p.step.k !== 'try' || !this.rules.play(e.fen, move)) return;
    const v = verdictOf(e, move);
    if (v !== 'ask') return this.conclude(move, v, e.kind === 'mistake' ? e.punish : []);
    // Another move: the engine plays it and searches after it, as for the cross-check. Without an engine it cannot be checked.
    if (!this.hasAux) return this.conclude(move, 'wrong', []);
    this.checkJob = -(Math.abs(this.checkJob) + 1);
    this.practice = { ...p, step: { k: 'checking', move } };
    this.send({ t: 'verify', job: this.checkJob, fen: e.fen, move, game: e.game });
  }
  private checked(move: string, score: Score, reply: string[]) {
    const p = this.practice, e = this.exercise;
    if (!p || !e || p.step.k !== 'checking' || p.step.move !== move) return;
    const v = verdictOf(e, move, score);
    this.conclude(move, v === 'ask' ? 'wrong' : v, reply);
  }
  /** The first answer to an exercise decides when it comes back; trying again changes nothing. */
  private conclude(move: string, v: 'right' | 'good' | 'wrong', reply: string[]) {
    const p = this.practice, e = this.exercise;
    if (!p || !e) return;
    const ok = v !== 'wrong';
    if (!p.tried) this.saveExercises(this.exercises.map(x => x.id === e.id ? answered(x, ok, dayOf(Date.now())) : x));
    this.practice = { ...p, tried: true, right: p.right + (ok && !p.tried ? 1 : 0), step: ok ? { k: 'right', move, good: v === 'good' } : { k: 'wrong', move, reply } };
  }
  /** Showing the solution before answering counts as a wrong answer. */
  showSolution() {
    const p = this.practice, e = this.exercise;
    if (!p || !e) return;
    if (!p.tried) this.saveExercises(this.exercises.map(x => x.id === e.id ? answered(x, false, dayOf(Date.now())) : x));
    this.practice = { ...p, tried: true, step: { k: 'shown' } };
  }
  retryExercise() { const p = this.practice; if (p) this.practice = { ...p, step: { k: 'try' } }; }
  nextExercise() {
    const p = this.practice;
    if (!p) return;
    this.practice = { ...p, at: p.at + 1, tried: false, step: { k: 'try' } };
    this.orientation = p.queue[p.at + 1]?.side ?? this.orientation;
  }
  /** A bad exercise goes away for good. */
  deleteExercise() {
    const p = this.practice, e = this.exercise;
    if (!p || !e) return;
    this.saveExercises(this.exercises.filter(x => x.id !== e.id));
    const queue = p.queue.filter(x => x.id !== e.id);
    this.practice = { ...p, queue, tried: false, step: { k: 'try' } };
    this.orientation = queue[p.at]?.side ?? this.orientation;
  }
}
export const s = new Session();
