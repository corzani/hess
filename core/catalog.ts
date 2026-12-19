/** Cosa si può installare e da dove. Solo fonti ufficiali dei rispettivi progetti. */
import { LICHESS } from '../shared/games/lichess.ts';
import { FAIRY } from '../shared/games/fairy.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import type { GameId } from '../shared/games/types.ts';
export interface CpuTarget { platform: string; arch: string; /** null = sconosciute (Windows, macOS): si prova e si collauda */ flags: Set<string> | null }
interface Variant { re: RegExp; needs?: string[] }
export interface Build { id: string; label: string; /** "linux-x64" → varianti, dalla più veloce alla più compatibile */ assets: Record<string, Variant[]> }
export interface CatalogEngine {
  id: string; name: string; about: string; repo: string; license: string;
  /** usa reti esterne: da solo non gioca */
  nets?: true;
  /** nome dell'eseguibile dentro l'archivio; per sistema ("linux-x64") se l'archivio li contiene tutti */
  exe: RegExp | Record<string, RegExp>;
  /** il gioco; assente = scacchi */
  game?: GameId;
  /** come parla, se non come l'app */
  dialect?: Dialect;
  builds: Build[];
  unsupported?: Record<string, string>;
  /** Lo stesso programma di un'altra voce (Fairy-Stockfish per più giochi): un solo file, scaricato una volta,
   *  installato per tutte le voci insieme; versioni provate e aggiornamenti sono quelli dell'altra voce. */
  same?: string;
}
/** Le voci che usano lo stesso file di c, c compresa. */
export const siblings = (c: CatalogEngine) => ENGINES.filter(x => (x.same ?? x.id) === (c.same ?? c.id));

const A512 = ['avx512f', 'avx512bw', 'avx512vl', 'avx512dq'];
const auto = (assets: Build['assets']): Build[] => [{ id: 'auto', label: '', assets }];
const FAIRY_BUILDS = auto({
  'linux-x64': [{ re: /^fairy-stockfish-largeboard_x86-64-bmi2$/, needs: ['avx2', 'bmi2'] }, { re: /^fairy-stockfish-largeboard_x86-64-modern$/, needs: ['popcnt', 'sse4_1'] }, { re: /^fairy-stockfish-largeboard_x86-64$/ }],
  'win32-x64': [{ re: /^fairy-stockfish-largeboard_x86-64-bmi2\.exe$/ }, { re: /^fairy-stockfish-largeboard_x86-64-modern\.exe$/ }, { re: /^fairy-stockfish-largeboard_x86-64\.exe$/ }],
});

export const ENGINES: CatalogEngine[] = [
  {
    id: 'stockfish', name: 'Stockfish', repo: 'official-stockfish/Stockfish', license: 'GPL-3.0', exe: /^stockfish[^/]*$/,
    about: 'Il più forte. Serve anche per controprova, minaccia, valore dei pezzi e revisione.',
    builds: auto({
      'linux-x64': [{ re: /^stockfish-linux-x86-64-universal\.tar\.gz$/ }], 'linux-arm64': [{ re: /^stockfish-linux-arm64-universal\.tar\.gz$/ }],
      'win32-x64': [{ re: /^stockfish-windows-x86-64-universal\.zip$/ }], 'win32-arm64': [{ re: /^stockfish-windows-arm64-universal\.zip$/ }],
      'darwin-x64': [{ re: /^stockfish-macos-universal\.tar\.gz$/ }], 'darwin-arm64': [{ re: /^stockfish-macos-universal\.tar\.gz$/ }],
    }),
  },
  {
    id: 'lc0', name: 'Leela Chess Zero', repo: 'LeelaChessZero/lc0', license: 'GPL-3.0', exe: /^lc0(\.exe|-v[^/]*-macos[^/]*)?$/, nets: true,
    about: 'Rete neurale e ricerca ad albero, come AlphaZero. Ragiona in modo molto diverso dagli altri.',
    builds: [
      { id: 'cpu', label: 'CPU (qualsiasi computer)', assets: {
        'win32-x64': [{ re: /^lc0-v[\d.]+-windows-cpu-dnnl\.zip$/ }], 'darwin-arm64': [{ re: /^lc0-v[\d.]+-macos_[\d.]+$/ }], 'darwin-x64': [{ re: /^lc0-v[\d.]+-macos_[\d.]+$/ }] } },
      { id: 'cuda', label: 'Scheda NVIDIA (molto più veloce)', assets: { 'win32-x64': [{ re: /^lc0-v[\d.]+-windows-gpu-nvidia-cuda12\.zip$/ }] } },
    ],
    unsupported: { linux: 'Il progetto Leela non pubblica un eseguibile per Linux. Se ne hai uno (compilato o dalla tua distribuzione), indicalo qui: le reti si scaricano comunque dall\'app.' },
  },
  {
    id: 'stormphrax', name: 'Stormphrax', repo: 'Ciekce/Stormphrax', license: 'GPL-3.0', exe: /^stormphrax/,
    about: 'Tra i più forti, con probabilità di vittoria.',
    builds: auto({
      'linux-x64': [{ re: /^stormphrax-[\d.]+-avx512$/, needs: A512 }, { re: /^stormphrax-[\d.]+-avx2-bmi2$/, needs: ['avx2', 'bmi2'] }, { re: /^stormphrax-[\d.]+-zen2$/, needs: ['avx2'] }],
      'win32-x64': [{ re: /^stormphrax-[\d.]+-avx2-bmi2\.exe$/ }, { re: /^stormphrax-[\d.]+-zen2\.exe$/ }],
      'darwin-arm64': [{ re: /^stormphrax-[\d.]+-apple-m1$/ }],
    }),
  },
  {
    id: 'plentychess', name: 'PlentyChess', repo: 'Yoshie2000/PlentyChess', license: 'GPL-3.0', exe: /^PlentyChess/i,
    about: 'Tra i più forti, gira anche su CPU vecchie.',
    builds: auto({
      'linux-x64': [{ re: /-linux-avx512$/, needs: A512 }, { re: /-linux-bmi2$/, needs: ['avx2', 'bmi2'] }, { re: /-linux-avx2$/, needs: ['avx2'] }, { re: /-linux-ssse3$/, needs: ['ssse3'] }, { re: /-linux-generic$/ }],
      'linux-arm64': [{ re: /-linux-neon$/ }],
      'win32-x64': [{ re: /-windows-bmi2\.exe$/ }, { re: /-windows-avx2\.exe$/ }, { re: /-windows-ssse3\.exe$/ }, { re: /-windows-generic\.exe$/ }],
      'darwin-arm64': [{ re: /-macos-neon$/ }],
    }),
  },
  {
    id: 'viridithas', name: 'Viridithas', repo: 'cosmobobak/viridithas', license: 'MIT', exe: /^viridithas/,
    about: 'Stile proprio e probabilità di vittoria. Calcola una sola linea.',
    builds: auto({
      'linux-x64': [{ re: /-linux-x86-64-v4$/, needs: A512 }, { re: /-linux-x86-64-v3$/, needs: ['avx2', 'bmi2'] }], 'linux-arm64': [{ re: /-linux-aarch64-generic$/ }],
      'win32-x64': [{ re: /-win-x86-64-v3\.exe$/ }], 'darwin-arm64': [{ re: /-macos-aarch64$/ }],
    }),
  },
  {
    id: 'reckless', name: 'Reckless', repo: 'codedeliveryservice/Reckless', license: 'AGPL-3.0', exe: /^reckless/i,
    about: 'Motore recente scritto in Rust, tra i più forti.',
    builds: auto({
      'linux-x64': [{ re: /-linux-avx512$/, needs: A512 }, { re: /-linux-avx2$/, needs: ['avx2'] }, { re: /-linux-generic$/ }],
      'win32-x64': [{ re: /-windows-avx2\.exe$/ }, { re: /-windows-generic\.exe$/ }], 'darwin-arm64': [{ re: /-macos$/ }], 'darwin-x64': [{ re: /-macos$/ }],
    }),
  },
  {
    id: 'berserk', name: 'Berserk', repo: 'jhonnold/berserk', license: 'GPL-3.0', exe: /^berserk/i,
    about: 'Motore storico, molto tattico.',
    builds: auto({ 'win32-x64': [{ re: /-avx2-pext\.exe$/ }, { re: /-avx2\.exe$/ }, { re: /-sse41\.exe$/ }, { re: /-x86-64\.exe$/ }] }),
    unsupported: { linux: 'Il progetto pubblica solo la versione Windows.', darwin: 'Il progetto pubblica solo la versione Windows.' },
  },
  {
    id: 'pikafish', name: 'Pikafish', repo: 'official-pikafish/Pikafish', license: 'GPL-3.0', game: 'xiangqi', dialect: { ranksFromZero: true },
    about: 'Il più forte a xiangqi: Stockfish adattato agli scacchi cinesi.',
    // Un solo archivio per tutti i sistemi, con la rete neurale accanto agli eseguibili.
    exe: { 'linux-x64': /^Pikafish-Linux-x86-64-universal$/, 'win32-x64': /^Pikafish-Windows-x86-64-universal\.exe$/, 'darwin-x64': /^Pikafish-MacOS-universal$/, 'darwin-arm64': /^Pikafish-MacOS-universal$/ },
    builds: auto(Object.fromEntries(['linux-x64', 'win32-x64', 'darwin-x64', 'darwin-arm64'].map(k => [k, [{ re: /^Pikafish\.[\d-]+\.7z$/ }]]))),
  },
  {
    id: 'fairy', name: 'Fairy-Stockfish', repo: 'fairy-stockfish/Fairy-Stockfish', license: 'GPL-3.0', game: 'xiangqi', dialect: { variant: 'xiangqi' },
    about: 'Stockfish per molte varianti: un secondo parere, diverso da Pikafish. Può anche giocare a forza ridotta. Lo stesso file serve anche per lo shogi.',
    exe: /^fairy-stockfish/,
    builds: FAIRY_BUILDS,
    unsupported: { darwin: 'Il progetto non pubblica una versione per macOS con la rete dello xiangqi.' },
  },
  {
    // Lo stesso programma della voce per lo xiangqi: lo stesso file, avviato con UCI_Variant shogi.
    id: 'fairy-shogi', name: 'Fairy-Stockfish', repo: 'fairy-stockfish/Fairy-Stockfish', license: 'GPL-3.0', game: 'shogi', dialect: { variant: 'shogi' }, same: 'fairy',
    about: 'Gioca anche a shogi, con la valutazione classica. Può giocare a forza ridotta. Lo stesso file serve anche per lo xiangqi. Per motori più forti (YaneuraOu e altri USI) usa «Aggiungi da file».',
    exe: /^fairy-stockfish/,
    builds: FAIRY_BUILDS,
    unsupported: { darwin: 'Il progetto non pubblica una versione per macOS.' },
  },
  // Le varianti degli scacchi di Lichess: sempre lo stesso file, con UCI_Variant uguale al nome del gioco.
  ...LICHESS.map((v): CatalogEngine => ({
    id: `fairy-${v}`, name: 'Fairy-Stockfish', repo: 'fairy-stockfish/Fairy-Stockfish', license: 'GPL-3.0', game: v, dialect: { variant: v }, same: 'fairy',
    about: 'Lo Stockfish delle varianti: conosce questa e molte altre, con la valutazione classica. Può giocare a forza ridotta. Lo stesso file serve per tutte le varianti, per lo xiangqi e per lo shogi.',
    exe: /^fairy-stockfish/,
    builds: FAIRY_BUILDS,
    unsupported: { darwin: 'Il progetto non pubblica una versione per macOS.' },
  })),
  // Le altre varianti di Fairy-Stockfish: ancora lo stesso file (il nome della variante può essere diverso dal gioco).
  ...FAIRY.map((v): CatalogEngine => ({
    id: `fairy-${v.id}`, name: 'Fairy-Stockfish', repo: 'fairy-stockfish/Fairy-Stockfish', license: 'GPL-3.0', game: v.id, dialect: { variant: v.variant }, same: 'fairy',
    about: 'Lo Stockfish delle varianti: conosce questa e molte altre, con la valutazione classica. Può giocare a forza ridotta. Lo stesso file serve per tutte le varianti, per lo xiangqi e per lo shogi.',
    exe: /^fairy-stockfish/,
    builds: FAIRY_BUILDS,
    unsupported: { darwin: 'Il progetto non pubblica una versione per macOS.' },
  })),
];
export const exeOf = (c: CatalogEngine, t: CpuTarget): RegExp => c.exe instanceof RegExp ? c.exe : c.exe[platformKey(t)] ?? /^$/;

export interface CatalogNet { id: string; name: string; group: 'forti' | 'umane'; about: string; url: string; mb: number; recommended?: true; /** Maia va usata senza ricerca: con la ricerca smette di giocare da umano */ nodes?: number }
const LC = 'https://storage.lczero.org/files/networks-contrib/';
export const NETS: CatalogNet[] = [
  { id: 't1-256', name: 'Leela T1 piccola', group: 'forti', about: 'Adatta alla CPU', url: LC + 't1-256x10-distilled-swa-2432500.pb.gz', mb: 37, recommended: true },
  { id: 't1-512', name: 'Leela T1 media', group: 'forti', about: 'CPU veloce o GPU media', url: LC + 't1-512x15x8h-distilled-swa-3395000.pb.gz', mb: 150 },
  { id: 't3-512', name: 'Leela T3 media', group: 'forti', about: 'CPU veloce o GPU media', url: LC + 'big-transformers/t3-512x15x16h-distill2-swa-03477500.pb.gz', mb: 155 },
  { id: 'bt3', name: 'Leela BT3 grande', group: 'forti', about: 'Scheda video con 3 GB', url: LC + 'BT3-768x15x24h-swa-2790000.pb.gz', mb: 191 },
  { id: 'bt4', name: 'Leela BT4 massima', group: 'forti', about: 'Quella dei tornei. Scheda video con 4 GB', url: LC + 'BT4-1024x15x32h-swa-6147500-policytune-332.pb.gz', mb: 383 },
  ...[1100, 1300, 1500, 1700, 1900].map((elo): CatalogNet => ({
    id: `maia-${elo}`, name: `Maia ${elo}`, group: 'umane', about: `La mossa tipica di un giocatore da ${elo}`,
    url: `https://github.com/CSSLab/maia-chess/releases/download/v1.0/maia-${elo}.pb.gz`, mb: 1.3, nodes: 1,
  })),
];

export interface Asset { name: string; size: number; digest: string | null; browser_download_url: string }
export interface Release { tag_name: string; prerelease: boolean; draft: boolean; assets: Asset[] }

export const compareVersions = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
export const platformKey = (t: CpuTarget) => `${t.platform}-${t.arch}`;
/** "sf_17.1" → 17.1, "Pikafish-2026-09-06" → 2026-09-06, "fairy_sf_14_0_1_xq" → 14.0.1 */
export const cleanVersion = (tag: string) => {
  const m = /\d(?:[\w.]|-(?=\d))*$/.exec(tag)?.[0];
  return m ? m.replace(/_/g, '.').replace(/(\.[a-z]+)+$/i, '') : tag;
};

/** Release stabile più recente con almeno un file adatto, e i file in ordine di preferenza. */
export function pickAssets(build: Build, releases: Release[], t: CpuTarget): { tag: string; assets: Asset[] } | null {
  const variants = (build.assets[platformKey(t)] ?? []).filter(v => !v.needs || !t.flags || v.needs.every(f => t.flags!.has(f)));
  for (const r of releases) {
    if (r.draft || r.prerelease) continue;
    const assets = variants.flatMap(v => r.assets.filter(a => v.re.test(a.name)).slice(0, 1));
    if (assets.length) return { tag: r.tag_name, assets };
  }
  return null;
}

/** Fra i file di un archivio, quello da avviare. */
export function chooseExe(files: string[], exe: RegExp, windows: boolean): string {
  const hit = files.filter(p => exe.test(p.split(/[\\/]/).at(-1)!) && (windows ? p.endsWith('.exe') : !/\.(md|txt|nnue|cpp|h|sh|cff)$/i.test(p))).sort((a, b) => a.length - b.length)[0];
  if (!hit) throw new Error('eseguibile non trovato nell\'archivio');
  return hit;
}
