import type { GameId } from './games/types.ts';
import type { NonEmpty } from './fp.ts';
/** Every score leaving the server is from WHITE's point of view. */
export type Score = { cp: number } | { mate: number };
export type Bound = 'lower' | 'upper';
/** white win / draw / black win, per thousand */
export type Wdl = [number, number, number];

/** The engine is reconsidering a line (fail high / fail low). */
export interface Probe { move: string; bound: Bound; score: Score; depth: number }

export interface Line {
  mp: number;
  depth: number;
  seldepth: number;
  score: Score;
  wdl?: Wdl;
  /** never empty: a line without moves is not reported */
  pv: NonEmpty<string>;
  /** depth at which the PV was computed: it may be older than the score */
  pvDepth: number;
  /** no exact score has arrived yet: what there is is only a bound */
  provisional?: Bound;
  probe?: Probe;
}

export interface HistoryPoint { t: number; depth: number; score: Score; move: string }

export interface Snapshot {
  lines: Line[];
  history: HistoryPoint[];
  nodes: number;
  nps: number;
  hashfull: number;
  tbhits: number;
  time: number;
  /** final move, set only when the search is over */
  bestmove?: string;
}

export type EngineStatus = 'off' | 'starting' | 'searching' | 'done' | 'crashed' | 'missing';

export interface EngineInfo { id: string; name: string; available: boolean; slot: number; /** changes when the program or net changes: used to restart the analysis */ rev: string; human: boolean;
  /** the game it knows */
  game: GameId;
  /** if it can play weaker (UCI_Elo), within which values */
  strength?: { min: number; max: number } }

/** Option declared by the engine in the UCI handshake: each type carries only what belongs to it. */
export type OptionDef = { name: string; def: string } & ({ type: 'check' | 'string' } | { type: 'spin'; min?: number; max?: number } | { type: 'combo'; vars: string[] });
export type TaskPhase = 'PREPARING' | 'DOWNLOADING' | 'DOWNLOADING_NET' | 'TESTING';
/** A job of the engine manager: running (with its progress) or failed (until the user closes the message). */
export type ManagerTask = { id: string; label: string } & ({ state: 'running'; phase: TaskPhase; done: number; total: number } | { state: 'failed'; error: string });
export interface ManagerState {
  engines: {
    id: string; name: string; about: string; license: string; home: string; nets: boolean; game: GameId;
    /** version = tested with this app; newer = more recent, not tested yet */
    builds: { id: string; label: string; version?: string; mb?: number; newer?: string; newerMb?: number }[];
    blocked?: string;
    /** vs = compared with the tested one */
    installed?: { version?: string; build?: string; managed: boolean; ok: boolean; vs: 'older' | 'tested' | 'newer' | 'unknown'; noEval: boolean };
  }[];
  nets: { id: string; name: string; group: 'strong' | 'human'; about: string; mb: number; recommended: boolean; installed: boolean }[];
  /** engines ready for use, with their settings; nets have parent "lc0" */
  entries: {
    id: string; name: string; path: string; ok: boolean; parent?: string; custom: boolean; net?: string; game: GameId;
    threads: number | null; hash: number | null; fixedNodes: boolean;
    options?: (OptionDef & { value: string })[]; optionsError?: string;
  }[];
  /** Syzygy tablebases: men = pieces covered by those fully installed; partial = files already downloaded by an interrupted download */
  tablebase: { dir: string; men: number; sets: { id: '345' | '6'; name: string; about: string; men: number; files: number; bytes: number; installed: boolean; partial: number }[] };
  tasks: ManagerTask[];
  threads: number; hash: number; cores: number;
  checking: boolean; offline: string; canPick: boolean; dir: string;
  /** the engines' cage: what it closes on this computer; null = engines run without it (browser, Windows, macOS) */
  cage: { files: boolean; network: boolean } | null;
}

export interface ReviewPoint { ply: number; score: Score; best?: string; pv: string[]; second?: { move: string; score: Score } }

export interface Xray {
  /** per square: what the piece there is worth */
  values: Record<string, number>;
  /** false if Stockfish does not answer "eval" as expected: only the square comparison is missing */
  compared: boolean;
  /** per square: what the same piece would be worth on each of the other squares */
  there: Record<string, Record<string, number>>;
  /** the best move in the position as it is */
  best: string;
  /** per square: the position without that piece, and what would be played. mate: without the piece there is mate in that many moves */
  without: Record<string, { fen: string; move: string; mate?: number }>;
  /** per piece type: what it is worth at the start */
  opening: Record<string, number>;
}

/** Who you play against: Maia of a level (like a person), or an engine, Stockfish even at limited strength. */
export type Opponent = { kind: 'maia'; elo: number } | { kind: 'engine'; id: string; elo?: number };

/** The clocks for the engine's "go", in ms: each side's time left and increment. */
export interface GoTimes { wtime: number; btime: number; winc: number; binc: number; /** shogi: each move within this, once the main time is over */ byoyomi?: number }

/** game: the game of the position; absent = chess. */
export type ClientMsg =
  | { t: 'analyse'; job: number; fen: string; moves: string[]; engines: string[]; multipv: number; movetime: number | null; game?: GameId }
  | { t: 'stop' }
  | { t: 'threat'; job: number; fen: string; game?: GameId }
  | { t: 'xray'; job: number; fen: string }
  | { t: 'verify'; job: number; fen: string; move: string; game?: GameId }
  /** a hint in the game against the computer: the engine's best line from the position */
  | { t: 'hint'; job: number; fen: string; game?: GameId }
  /** starting fen plus moves: Maia also looks at earlier positions */
  | { t: 'human'; job: number; fen: string; moves: string[] }
  | { t: 'review'; job: number; fen: string; moves: string[]; nodes: number; game?: GameId }
  | { t: 'review-stop' }
  /** the computer's move in the game against it */
  /** seat: which engine plays (0 against the user; 0 and 1 when two engines play each other); movetime: ms per move without a clock (default 1 s) */
  | { t: 'play'; job: number; fen: string; moves: string[]; opponent: Opponent; game?: GameId; clock?: GoTimes; seat?: number; movetime?: number }
  | { t: 'mgr-open' } | { t: 'mgr-close' }
  | { t: 'mgr-install'; id: string; build?: string; newer?: boolean }
  | { t: 'mgr-net'; id: string; build?: string }
  | { t: 'mgr-cancel'; id: string }
  | { t: 'mgr-remove'; id: string }
  | { t: 'mgr-settings'; threads: number; hash: number }
  | { t: 'mgr-options'; id: string }
  /** null = back to the automatic or default value */
  | { t: 'mgr-config'; id: string; threads?: number | null; hash?: number | null; option?: { name: string; value: string | null } }
  | { t: 'mgr-reset'; id: string }
  | { t: 'mgr-tb'; id: '345' | '6' } | { t: 'mgr-tb-remove'; id: '345' | '6' };

export type ServerMsg =
  /** aux: for each game, the engine for quick queries (cross-check, threat, review) */
  | { t: 'hello'; engines: EngineInfo[]; threads: number; aux: Partial<Record<GameId, string>>; /** Maia levels ready */ levels: number[]; /** pieces covered by the installed tablebases (0 = none) */ tb: number }
  | { t: 'snap'; job: number; engine: string; snap: Snapshot }
  | { t: 'status'; job: number; engine: string; status: EngineStatus; caps?: { multipv: boolean; wdl: boolean }; detail?: string }
  | { t: 'threat'; job: number; threat: { pv: NonEmpty<string>; before: Score; after: Score } | null; reason?: string }
  | ({ t: 'xray'; job: number } & (Xray | { values: null; reason: string }))
  | { t: 'verify'; job: number; move: string; score: Score; reply: string[] }
  | { t: 'hint'; job: number; pv: NonEmpty<string>; score: Score } | { t: 'hint'; job: number; pv: null; reason: string }
  /** per level, probability in % of each legal move */
  | { t: 'human'; job: number; levels: { elo: number; moves: Record<string, number> }[]; reason?: string }
  | { t: 'review'; job: number; point: ReviewPoint; total: number }
  | { t: 'review-end'; job: number; error?: string }
  | { t: 'played'; job: number; move: string; reason?: undefined } | { t: 'played'; job: number; move: null; reason: string }
  | { t: 'mgr'; state: ManagerState }
  /** the engines updating by themselves at startup (empty = none, or all done): shown before the game picker */
  | { t: 'startup'; tasks: ManagerTask[] }
  | { t: 'error'; message: string };
