/** What can be installed and from where. Only the projects' own official sources. Texts are English keys, translated when sent. */
import { LICHESS } from '../shared/games/lichess.ts';
import { FAIRY, type FairyDef } from '../shared/games/fairy.ts';
import type { Dialect } from '../shared/games/dialect.ts';
import type { GameId } from '../shared/games/types.ts';
import { t, tx, type Key } from '../shared/i18n.ts';
export interface CpuTarget { platform: string; arch: string; /** null = unknown (Windows, macOS): try and test */ flags: Set<string> | null }
interface Variant { re: RegExp; needs?: string[] }
export interface Build {
  id: string; label: Key | ''; /** "linux-x64" → variants, from the fastest to the most compatible */ assets: Record<string, Variant[]>;
  /** files of the same release put beside the executable (nets); a release without them is not suitable */
  beside?: RegExp[];
}
export interface CatalogEngine {
  id: string; name: string; about: Key; repo: string; license: string;
  /** uses external nets: it does not play alone */
  nets?: true;
  /** name of the executable inside the archive; per system ("linux-x64") if the archive holds them all */
  exe: RegExp | Record<string, RegExp>;
  /** the game; absent = chess */
  game?: GameId;
  /** how it talks, when not like the app */
  dialect?: Dialect;
  builds: Build[];
  unsupported?: Record<string, Key>;
  /** The same program as another entry (Fairy-Stockfish for several games): one file, downloaded once,
   *  installed for all entries together; tested versions and updates are the other entry's. */
  same?: string;
}
/** The entries that use the same file as c, c included. */
export const siblings = (c: CatalogEngine) => ENGINES.filter(x => (x.same ?? x.id) === (c.same ?? c.id));

const A512 = ['avx512f', 'avx512bw', 'avx512vl', 'avx512dq'];
const auto = (assets: Build['assets']): Build[] => [{ id: 'auto', label: '', assets }];
/** Fairy-Stockfish built by the app's project from the same code as the rules in the page (ffish.js), so the two
 *  always agree (see https://github.com/corzani/Fairy-Stockfish/tree/hess): engine and ffish come from one release. */
const FAIRY_REPO = 'corzani/Fairy-Stockfish';
/** Engines published by the app's own project: kept at the version tested with the app, without asking (see changes.ts stale). */
export const ours = (c: CatalogEngine) => c.repo === FAIRY_REPO;
/** Fairy-Stockfish 14.0.1 XQ's xiangqi net (the name is the start of its SHA-256): some 500 Elo in xiangqi. */
export const XIANGQI_NET = 'xiangqi-83f16c17fe26.nnue';
/** Janggi's net, from the same release: given as EvalFile to the four janggi rule sets. */
export const JANGGI_NET = 'janggi-85de3dae670a.nnue';
const NET_RE = (n: string) => new RegExp(`^${n.replace('.', '\\.')}$`);
const FAIRY_BUILDS: Build[] = auto({
  'linux-x64': [{ re: /^fairy-stockfish-largeboard_x86-64-bmi2$/, needs: ['avx2', 'bmi2'] }, { re: /^fairy-stockfish-largeboard_x86-64-modern$/, needs: ['popcnt', 'sse4_1'] }, { re: /^fairy-stockfish-largeboard_x86-64$/ }],
  'win32-x64': [{ re: /^fairy-stockfish-largeboard_x86-64-bmi2\.exe$/ }, { re: /^fairy-stockfish-largeboard_x86-64-modern\.exe$/ }, { re: /^fairy-stockfish-largeboard_x86-64\.exe$/ }],
}).map(b => ({ ...b, beside: [NET_RE(XIANGQI_NET), NET_RE(JANGGI_NET)] }));

export const ENGINES: CatalogEngine[] = [
  {
    id: 'stockfish', name: 'Stockfish', repo: 'official-stockfish/Stockfish', license: 'GPL-3.0', exe: /^stockfish[^/]*$/,
    about: 'STRONGEST_ALSO_USED_FOR_CROSS',
    builds: auto({
      'linux-x64': [{ re: /^stockfish-linux-x86-64-universal\.tar\.gz$/ }], 'linux-arm64': [{ re: /^stockfish-linux-arm64-universal\.tar\.gz$/ }],
      'win32-x64': [{ re: /^stockfish-windows-x86-64-universal\.zip$/ }], 'win32-arm64': [{ re: /^stockfish-windows-arm64-universal\.zip$/ }],
      'darwin-x64': [{ re: /^stockfish-macos-universal\.tar\.gz$/ }], 'darwin-arm64': [{ re: /^stockfish-macos-universal\.tar\.gz$/ }],
    }),
  },
  {
    id: 'lc0', name: 'Leela Chess Zero', repo: 'LeelaChessZero/lc0', license: 'GPL-3.0', exe: /^lc0(\.exe|-v[^/]*-macos[^/]*)?$/, nets: true,
    about: 'NEURAL_NET_AND_TREE_SEARCH',
    builds: [
      { id: 'cpu', label: 'CPU_ANY_COMPUTER', assets: {
        'win32-x64': [{ re: /^lc0-v[\d.]+-windows-cpu-dnnl\.zip$/ }], 'darwin-arm64': [{ re: /^lc0-v[\d.]+-macos_[\d.]+$/ }], 'darwin-x64': [{ re: /^lc0-v[\d.]+-macos_[\d.]+$/ }] } },
      { id: 'cuda', label: 'NVIDIA_CARD_MUCH_FASTER', assets: { 'win32-x64': [{ re: /^lc0-v[\d.]+-windows-gpu-nvidia-cuda12\.zip$/ }] } },
    ],
    unsupported: { linux: 'LEELA_PROJECT_DOES_NOT_PUBLISH' },
  },
  {
    id: 'stormphrax', name: 'Stormphrax', repo: 'Ciekce/Stormphrax', license: 'GPL-3.0', exe: /^stormphrax/,
    about: 'AMONG_STRONGEST_WITH_WINNING_CHANCES',
    builds: auto({
      'linux-x64': [{ re: /^stormphrax-[\d.]+-avx512$/, needs: A512 }, { re: /^stormphrax-[\d.]+-avx2-bmi2$/, needs: ['avx2', 'bmi2'] }, { re: /^stormphrax-[\d.]+-zen2$/, needs: ['avx2'] }],
      'win32-x64': [{ re: /^stormphrax-[\d.]+-avx2-bmi2\.exe$/ }, { re: /^stormphrax-[\d.]+-zen2\.exe$/ }],
      'darwin-arm64': [{ re: /^stormphrax-[\d.]+-apple-m1$/ }],
    }),
  },
  {
    id: 'plentychess', name: 'PlentyChess', repo: 'Yoshie2000/PlentyChess', license: 'GPL-3.0', exe: /^PlentyChess/i,
    about: 'AMONG_STRONGEST_RUNS_ON_OLD',
    builds: auto({
      'linux-x64': [{ re: /-linux-avx512$/, needs: A512 }, { re: /-linux-bmi2$/, needs: ['avx2', 'bmi2'] }, { re: /-linux-avx2$/, needs: ['avx2'] }, { re: /-linux-ssse3$/, needs: ['ssse3'] }, { re: /-linux-generic$/ }],
      'linux-arm64': [{ re: /-linux-neon$/ }],
      'win32-x64': [{ re: /-windows-bmi2\.exe$/ }, { re: /-windows-avx2\.exe$/ }, { re: /-windows-ssse3\.exe$/ }, { re: /-windows-generic\.exe$/ }],
      'darwin-arm64': [{ re: /-macos-neon$/ }],
    }),
  },
  {
    id: 'viridithas', name: 'Viridithas', repo: 'cosmobobak/viridithas', license: 'MIT', exe: /^viridithas/,
    about: 'ITS_OWN_STYLE_AND_WINNING',
    builds: auto({
      'linux-x64': [{ re: /-linux-x86-64-v4$/, needs: A512 }, { re: /-linux-x86-64-v3$/, needs: ['avx2', 'bmi2'] }], 'linux-arm64': [{ re: /-linux-aarch64-generic$/ }],
      'win32-x64': [{ re: /-win-x86-64-v3\.exe$/ }], 'darwin-arm64': [{ re: /-macos-aarch64$/ }],
    }),
  },
  {
    id: 'reckless', name: 'Reckless', repo: 'codedeliveryservice/Reckless', license: 'AGPL-3.0', exe: /^reckless/i,
    about: 'RECENT_ENGINE_WRITTEN_IN_RUST',
    builds: auto({
      'linux-x64': [{ re: /-linux-avx512$/, needs: A512 }, { re: /-linux-avx2$/, needs: ['avx2'] }, { re: /-linux-generic$/ }],
      'win32-x64': [{ re: /-windows-avx2\.exe$/ }, { re: /-windows-generic\.exe$/ }], 'darwin-arm64': [{ re: /-macos$/ }], 'darwin-x64': [{ re: /-macos$/ }],
    }),
  },
  {
    id: 'berserk', name: 'Berserk', repo: 'jhonnold/berserk', license: 'GPL-3.0', exe: /^berserk/i,
    about: 'LONG_STANDING_ENGINE_VERY_TACTICAL',
    builds: auto({ 'win32-x64': [{ re: /-avx2-pext\.exe$/ }, { re: /-avx2\.exe$/ }, { re: /-sse41\.exe$/ }, { re: /-x86-64\.exe$/ }] }),
    unsupported: { linux: 'PROJECT_PUBLISHES_ONLY_WINDOWS_VERSION', darwin: 'PROJECT_PUBLISHES_ONLY_WINDOWS_VERSION' },
  },
  {
    id: 'pikafish', name: 'Pikafish', repo: 'official-pikafish/Pikafish', license: 'GPL-3.0', game: 'xiangqi', dialect: { ranksFromZero: true },
    about: 'STRONGEST_AT_XIANGQI_STOCKFISH_ADAPTED',
    // One archive for every system, with the neural net next to the executables.
    exe: { 'linux-x64': /^Pikafish-Linux-x86-64-universal$/, 'win32-x64': /^Pikafish-Windows-x86-64-universal\.exe$/, 'darwin-x64': /^Pikafish-MacOS-universal$/, 'darwin-arm64': /^Pikafish-MacOS-universal$/ },
    builds: auto(Object.fromEntries(['linux-x64', 'win32-x64', 'darwin-x64', 'darwin-arm64'].map(k => [k, [{ re: /^Pikafish\.[\d-]+\.7z$/ }]]))),
  },
  {
    id: 'fairy', name: 'Fairy-Stockfish', repo: FAIRY_REPO, license: 'GPL-3.0', game: 'xiangqi', dialect: { variant: 'xiangqi', evalFile: XIANGQI_NET },
    about: 'STOCKFISH_FOR_MANY_VARIANTS_SECOND',
    exe: /^fairy-stockfish/,
    builds: FAIRY_BUILDS,
    unsupported: { darwin: 'PROJECT_DOES_NOT_PUBLISH_MACOS' },
  },
  {
    // The same program as the xiangqi entry: the same file, started with UCI_Variant shogi.
    id: 'fairy-shogi', name: 'Fairy-Stockfish', repo: FAIRY_REPO, license: 'GPL-3.0', game: 'shogi', dialect: { variant: 'shogi' }, same: 'fairy',
    about: 'IT_PLAYS_SHOGI_TOO_WITH',
    exe: /^fairy-stockfish/,
    builds: FAIRY_BUILDS,
    unsupported: { darwin: 'PROJECT_DOES_NOT_PUBLISH_MACOS_VERSION' },
  },
  // The Lichess chess variants: always the same file, with UCI_Variant equal to the game's name.
  ...LICHESS.map((v): CatalogEngine => ({
    id: `fairy-${v}`, name: 'Fairy-Stockfish', repo: FAIRY_REPO, license: 'GPL-3.0', game: v, dialect: { variant: v }, same: 'fairy',
    about: 'STOCKFISH_OF_VARIANTS_IT_KNOWS',
    exe: /^fairy-stockfish/,
    builds: FAIRY_BUILDS,
    unsupported: { darwin: 'PROJECT_DOES_NOT_PUBLISH_MACOS_VERSION' },
  })),
  // The other Fairy-Stockfish variants: still the same file (the variant's name may differ from the game's).
  ...(FAIRY as readonly FairyDef[]).map((v): CatalogEngine => ({
    id: `fairy-${v.id}`, name: 'Fairy-Stockfish', repo: FAIRY_REPO, license: 'GPL-3.0', game: v.id as GameId, same: 'fairy',
    dialect: v.board === 'janggi' ? { variant: v.variant, evalFile: JANGGI_NET } : { variant: v.variant },
    about: 'STOCKFISH_OF_VARIANTS_IT_KNOWS',
    exe: /^fairy-stockfish/,
    builds: FAIRY_BUILDS,
    unsupported: { darwin: 'PROJECT_DOES_NOT_PUBLISH_MACOS_VERSION' },
  })),
];
export const exeOf = (c: CatalogEngine, t: CpuTarget): RegExp => c.exe instanceof RegExp ? c.exe : c.exe[platformKey(t)] ?? /^$/;

export interface CatalogNet { id: string; name: string; group: 'strong' | 'human'; about: Key; url: string; mb: number; recommended?: true; /** Maia must be used without search: with search it stops playing like a human */ nodes?: number; elo?: number }
const LC = 'https://storage.lczero.org/files/networks-contrib/';
export const NETS: CatalogNet[] = [
  { id: 't1-256', name: 'LEELA_T1_SMALL', group: 'strong', about: 'SUITED_TO_CPU', url: LC + 't1-256x10-distilled-swa-2432500.pb.gz', mb: 37, recommended: true },
  { id: 't1-512', name: 'LEELA_T1_MEDIUM', group: 'strong', about: 'FAST_CPU_OR_MID_RANGE', url: LC + 't1-512x15x8h-distilled-swa-3395000.pb.gz', mb: 150 },
  { id: 't3-512', name: 'LEELA_T3_MEDIUM', group: 'strong', about: 'FAST_CPU_OR_MID_RANGE', url: LC + 'big-transformers/t3-512x15x16h-distill2-swa-03477500.pb.gz', mb: 155 },
  { id: 'bt3', name: 'LEELA_BT3_LARGE', group: 'strong', about: 'GRAPHICS_CARD_WITH_3_GB', url: LC + 'BT3-768x15x24h-swa-2790000.pb.gz', mb: 191 },
  { id: 'bt4', name: 'LEELA_BT4_MAXIMUM', group: 'strong', about: 'TOURNAMENT_ONE_GRAPHICS_CARD_WITH', url: LC + 'BT4-1024x15x32h-swa-6147500-policytune-332.pb.gz', mb: 383 },
  ...[1100, 1300, 1500, 1700, 1900].map((elo): CatalogNet => ({
    id: `maia-${elo}`, name: `Maia ${elo}`, group: 'human', about: 'TYPICAL_MOVE_OF_ELO_PLAYER', elo,
    url: `https://github.com/CSSLab/maia-chess/releases/download/v1.0/maia-${elo}.pb.gz`, mb: 1.3, nodes: 1,
  })),
];

export interface Asset { name: string; size: number; digest: string | null; browser_download_url: string }
export interface Release { tag_name: string; prerelease: boolean; draft: boolean; assets: Asset[] }

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
const asAsset = (a: unknown): Asset[] => isObj(a) && typeof a.name === 'string' && typeof a.size === 'number' && typeof a.browser_download_url === 'string'
  ? [{ name: a.name, size: a.size, digest: typeof a.digest === 'string' ? a.digest : null, browser_download_url: a.browser_download_url }] : [];
/** GitHub's list of releases (or the cache of it), checked: published releases only, with only the fields used;
 *  anything not in that shape is left out. */
export const parseReleases = (json: unknown): Release[] => (Array.isArray(json) ? json : []).flatMap(r =>
  isObj(r) && typeof r.tag_name === 'string' && !r.draft && !r.prerelease && Array.isArray(r.assets)
    ? [{ tag_name: r.tag_name, draft: false, prerelease: false, assets: r.assets.flatMap(asAsset) }] : []);
export const compareVersions = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
export const platformKey = (t: CpuTarget) => `${t.platform}-${t.arch}`;
/** "sf_17.1" → 17.1, "Pikafish-2026-09-06" → 2026-09-06, "fairy_sf_14_0_1_xq" → 14.0.1 */
export const cleanVersion = (tag: string) => {
  const m = /\d(?:[\w.]|-(?=\d))*$/.exec(tag)?.[0];
  return m ? m.replace(/_/g, '.').replace(/(\.[a-z]+)+$/i, '') : tag;
};

/** Most recent stable release with at least one suitable file, and the files in order of preference;
 *  beside: the files that go next to the executable, all of them, or the release is not suitable. */
export function pickAssets(build: Build, releases: Release[], t: CpuTarget): { tag: string; assets: Asset[]; beside: Asset[] } | null {
  const variants = (build.assets[platformKey(t)] ?? []).filter(v => !v.needs || !t.flags || v.needs.every(f => t.flags?.has(f)));
  for (const r of releases) {
    if (r.draft || r.prerelease) continue;
    const assets = variants.flatMap(v => r.assets.filter(a => v.re.test(a.name)).slice(0, 1));
    const beside = (build.beside ?? []).flatMap(re => r.assets.filter(a => re.test(a.name)).slice(0, 1));
    if (assets.length && beside.length === (build.beside ?? []).length) return { tag: r.tag_name, assets, beside };
  }
  return null;
}

/** Among an archive's files, the one to run. */
export function chooseExe(files: string[], exe: RegExp, windows: boolean): string {
  const hit = files.filter(p => exe.test(p.split(/[\\/]/).at(-1)!) && (windows ? p.endsWith('.exe') : !/\.(md|txt|nnue|cpp|h|sh|cff)$/i.test(p))).sort((a, b) => a.length - b.length)[0];
  if (!hit) throw new Error(t('EXECUTABLE_NOT_FOUND_IN_ARCHIVE'));
  return hit;
}

/** The shown name of a Leela net entry, from the catalogue (older data stored the name in Italian). */
export const netName = (e: { net?: string }) => {
  const n = e.net ? NETS.find(x => x.id === e.net) : undefined;
  return n && tx(n.name);
};
