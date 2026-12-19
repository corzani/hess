import { EventEmitter } from 'node:events';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { cores, exists, readText, setAside, writeText } from '#host/sys.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import type { GameId } from '../shared/games/types.ts';

/** Un motore pronto all'uso. Con Leela ogni rete è una voce a sé, sullo stesso eseguibile. */
export interface Entry {
  id: string; name: string; path: string; args?: string[]; slot: number;
  /** voce del catalogo da cui viene */
  source?: string; version?: string; build?: string; net?: string;
  options?: Record<string, string>; maxThreads?: number; nodes?: number;
  /** scelte dell'utente; assenti = automatico */
  threads?: number; hash?: number;
  stockfish?: boolean;
  /** il gioco che conosce; assente = scacchi */
  game?: GameId;
  /** come parla, se non come l'app: UCI_Variant, traverse da 0 */
  dialect?: Dialect;
  /** il collaudo ha trovato che "eval" manca o ha cambiato formato */
  noEval?: boolean;
}
export interface Runtime { path: string; version?: string; build?: string }
interface Data {
  threads: number; hash: number; engines: Entry[]; lc0?: Runtime;
  /** voci del catalogo che l'utente ha tolto pur avendone il file (Fairy-Stockfish per un gioco): non si rimettono da sole */
  declined?: string[];
  /** tablebase Syzygy installate per intero; next = fin dove è arrivato un download interrotto (si riprende da lì) */
  tablebase?: { sets: ('345' | '6')[]; next?: { set: '345' | '6'; i: number } };
}

/** Elenco persistente dei motori dell'utente, nella sua cartella dati. Emette "change". */
export class Registry extends EventEmitter {
  readonly dir: string;
  data: Data;
  private file: string;

  constructor(dir: string, legacy?: string) {
    super();
    this.setMaxListeners(0);
    this.dir = dir;
    this.file = join(dir, 'motori.json');
    this.data = { threads: Math.max(1, Math.floor(cores() * 0.6)), hash: 256, engines: [] };
    const text = readText(this.file);
    if (text !== null) {
      try {
        const d = { ...this.data, ...JSON.parse(text) } as Data;
        if (!Array.isArray(d.engines) || !d.engines.every(e => e && typeof e.id === 'string' && typeof e.path === 'string') || !(d.threads >= 1) || !(d.hash >= 1)) throw new Error('forma sbagliata');
        this.data = d;
      }
      catch { setAside(this.file); } // non si perde, ma nemmeno blocca l'avvio
    } else if (legacy && exists(legacy)) this.importLegacy(legacy);
  }

  /** engines.json del progetto: comodo in sviluppo, assente nell'eseguibile distribuito. */
  private importLegacy(file: string) {
    const old = JSON.parse(readText(file)!) as { threads: number; hash: number; engines: { id: string; name: string; path: string; args?: string[] }[] };
    const engines = old.engines.map((e, i): Entry => ({ ...e, path: resolve(file, '..', e.path), slot: i + 1, stockfish: e.id === 'stockfish' })).filter(e => exists(e.path));
    this.data = { ...this.data, threads: old.threads, hash: old.hash, engines };
    this.save();
  }

  /** I percorsi dentro la cartella dati si salvano relativi: la cartella si può spostare. */
  abs(p: string) { return isAbsolute(p) ? p : join(this.dir, p); }
  rel(p: string) { return p.startsWith(this.dir + sep) ? p.slice(this.dir.length + 1) : p; }
  owns(p: string) { return this.abs(p).startsWith(join(this.dir, 'engines') + sep) || this.abs(p).startsWith(join(this.dir, 'nets') + sep); }
  available(e: Entry) { return exists(this.abs(e.path)) && (!e.options?.WeightsFile || exists(this.abs(e.options.WeightsFile))); }

  /** Colore fisso per motore: il meno usato fra gli otto. */
  freeSlot() {
    const use = (n: number) => this.data.engines.filter(e => e.slot === n).length;
    return [1, 2, 3, 4, 5, 6, 7, 8].reduce((a, b) => (use(b) < use(a) ? b : a));
  }
  put(e: Omit<Entry, 'slot'>) {
    const i = this.data.engines.findIndex(x => x.id === e.id);
    if (i >= 0) this.data.engines[i] = { ...e, slot: this.data.engines[i].slot };
    else this.data.engines.push({ ...e, slot: this.freeSlot() });
    this.commit();
  }
  remove(id: string) { this.data.engines = this.data.engines.filter(e => e.id !== id); this.commit(); }
  commit() { this.save(); this.emit('change'); }
  /** Salva senza avvisare nessuno: per i passi intermedi che non cambiano cosa usano i motori. */
  save() {
    writeText(this.file, JSON.stringify(this.data, null, 2));
  }
}
