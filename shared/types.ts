import type { GameId } from './games/types.ts';
/** Tutti i punteggi che escono dal server sono dal punto di vista del BIANCO. */
export type Score = { cp: number } | { mate: number };
export type Bound = 'lower' | 'upper';
/** vittoria bianco / patta / vittoria nero, per mille */
export type Wdl = [number, number, number];

/** Il motore sta rimettendo in discussione una linea (fail high / fail low). */
export interface Probe { move: string; bound: Bound; score: Score; depth: number }

export interface Line {
  mp: number;
  depth: number;
  seldepth: number;
  score: Score;
  wdl?: Wdl;
  pv: string[];
  /** profondità a cui è stata calcolata la PV: può essere più vecchia del punteggio */
  pvDepth: number;
  /** non è ancora arrivato un punteggio esatto: quello che c'è è solo un limite */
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
  /** mossa finale, valorizzata solo a ricerca conclusa */
  bestmove?: string;
}

export type EngineStatus = 'off' | 'starting' | 'searching' | 'done' | 'crashed' | 'missing';

export interface EngineInfo { id: string; name: string; available: boolean; slot: number; /** cambia quando cambia il programma o la rete: serve a rilanciare l'analisi */ rev: string; human: boolean;
  /** il gioco che conosce */
  game: GameId;
  /** se sa giocare più debole (UCI_Elo), fra quali valori */
  strength?: { min: number; max: number } }

/** Opzione dichiarata dal motore nell'handshake UCI. */
export interface OptionDef { name: string; type: 'check' | 'spin' | 'combo' | 'string'; def: string; min?: number; max?: number; vars?: string[] }
export interface ManagerTask { id: string; label: string; phase: string; done: number; total: number; error?: string }
export interface ManagerState {
  engines: {
    id: string; name: string; about: string; license: string; home: string; nets: boolean; game: GameId;
    /** version = provata con quest'app; newer = più recente, non ancora provata */
    builds: { id: string; label: string; version?: string; mb?: number; newer?: string; newerMb?: number }[];
    blocked?: string;
    /** vs = rispetto a quella provata */
    installed?: { version?: string; build?: string; managed: boolean; ok: boolean; vs: 'older' | 'tested' | 'newer' | 'unknown'; noEval: boolean };
  }[];
  nets: { id: string; name: string; group: 'forti' | 'umane'; about: string; mb: number; recommended: boolean; installed: boolean }[];
  /** motori pronti all'uso, con le loro impostazioni; le reti hanno parent "lc0" */
  entries: {
    id: string; name: string; path: string; ok: boolean; parent?: string; custom: boolean; net?: string; game: GameId;
    threads: number | null; hash: number | null; fixedNodes: boolean;
    options?: (OptionDef & { value: string })[]; optionsError?: string;
  }[];
  /** tablebase Syzygy: men = pezzi coperti da quelle installate per intero; partial = file già scaricati di un download interrotto */
  tablebase: { dir: string; men: number; sets: { id: '345' | '6'; name: string; about: string; men: number; files: number; bytes: number; installed: boolean; partial: number }[] };
  tasks: ManagerTask[];
  threads: number; hash: number; cores: number;
  checking: boolean; offline: string; canPick: boolean; dir: string;
}

export interface ReviewPoint { ply: number; score: Score; best?: string; pv: string[]; second?: { move: string; score: Score } }

export interface Xray {
  /** per casa: quanto vale il pezzo che c'è */
  values: Record<string, number>;
  /** false se Stockfish non risponde a "eval" come ci si aspetta: manca solo il confronto fra case */
  compared: boolean;
  /** per casa: quanto varrebbe lo stesso pezzo su ognuna delle altre */
  there: Record<string, Record<string, number>>;
  /** la mossa migliore nella posizione così com'è */
  best: string;
  /** per casa: la posizione senza quel pezzo, e cosa si giocherebbe. mate: senza il pezzo c'è matto in tante mosse */
  without: Record<string, { fen: string; move: string; mate?: number }>;
  /** per tipo di pezzo: quanto vale a inizio partita */
  opening: Record<string, number>;
}

/** Contro chi si gioca: Maia di un livello (come una persona), oppure un motore, Stockfish anche a forza limitata. */
export type Opponent = { kind: 'maia'; elo: number } | { kind: 'engine'; id: string; elo?: number };

/** game: il gioco della posizione; assente = scacchi. */
export type ClientMsg =
  | { t: 'analyse'; job: number; fen: string; moves: string[]; engines: string[]; multipv: number; movetime: number | null; game?: GameId }
  | { t: 'stop' }
  | { t: 'threat'; job: number; fen: string; game?: GameId }
  | { t: 'xray'; job: number; fen: string }
  | { t: 'verify'; job: number; fen: string; move: string; game?: GameId }
  /** fen iniziale più mosse: Maia guarda anche le posizioni precedenti */
  | { t: 'human'; job: number; fen: string; moves: string[] }
  | { t: 'review'; job: number; fen: string; moves: string[]; nodes: number; game?: GameId }
  | { t: 'review-stop' }
  /** la mossa del computer nella partita contro di lui */
  | { t: 'play'; job: number; fen: string; moves: string[]; opponent: Opponent; game?: GameId }
  | { t: 'mgr-open' } | { t: 'mgr-close' }
  | { t: 'mgr-install'; id: string; build?: string; newer?: boolean }
  | { t: 'mgr-net'; id: string; build?: string }
  | { t: 'mgr-cancel'; id: string }
  | { t: 'mgr-remove'; id: string }
  | { t: 'mgr-settings'; threads: number; hash: number }
  | { t: 'mgr-options'; id: string }
  /** null = torna al valore automatico o predefinito */
  | { t: 'mgr-config'; id: string; threads?: number | null; hash?: number | null; option?: { name: string; value: string | null } }
  | { t: 'mgr-reset'; id: string }
  | { t: 'mgr-tb'; id: '345' | '6' } | { t: 'mgr-tb-remove'; id: '345' | '6' };

export type ServerMsg =
  /** aux: per ogni gioco, il motore delle domande brevi (controprova, minaccia, revisione) */
  | { t: 'hello'; engines: EngineInfo[]; threads: number; aux: Partial<Record<GameId, string>>; /** livelli Maia pronti */ levels: number[]; /** pezzi coperti dalle tablebase installate (0 = nessuna) */ tb: number }
  | { t: 'snap'; job: number; engine: string; snap: Snapshot }
  | { t: 'status'; job: number; engine: string; status: EngineStatus; caps?: { multipv: boolean; wdl: boolean }; detail?: string }
  | { t: 'threat'; job: number; threat: { pv: string[]; before: Score; after: Score } | null; reason?: string }
  | ({ t: 'xray'; job: number } & (Xray | { values: null; reason: string }))
  | { t: 'verify'; job: number; move: string; score: Score; reply: string[] }
  /** per livello, probabilità in % di ogni mossa legale */
  | { t: 'human'; job: number; levels: { elo: number; moves: Record<string, number> }[]; reason?: string }
  | { t: 'review'; job: number; point: ReviewPoint; total: number }
  | { t: 'review-end'; job: number; error?: string }
  | { t: 'played'; job: number; move: string; reason?: undefined } | { t: 'played'; job: number; move: null; reason: string }
  | { t: 'mgr'; state: ManagerState }
  | { t: 'error'; message: string };
