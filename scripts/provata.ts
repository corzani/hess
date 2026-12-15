/**
 * Fissa in core/tested.json la versione che l'app installa di norma.
 *   npm run provata -- stockfish            ultima stabile
 *   npm run provata -- stockfish@sf_20      una precisa
 * Prima provala dall'app ("Prova la …"): qui la dichiari buona per tutti.
 * Se il progetto non pubblica lo SHA-256 di un file (Fairy-Stockfish), lo si calcola qui scaricandolo:
 * l'app poi installa solo un file identico a quello provato.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { ENGINES, pickAssets, type Release } from '../core/catalog.ts';

const file = new URL('../core/tested.json', import.meta.url);
const tested = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Release[]>;
const args = process.argv.slice(2);
if (!args.length) { console.error(`Indica un motore: ${ENGINES.map(e => e.id).join(', ')}`); process.exit(1); }
for (const arg of args) {
  const [id, tag] = arg.split('@');
  const c = ENGINES.find(e => e.id === id);
  if (!c) { console.error(`Motore sconosciuto: ${id}`); process.exit(1); }
  if (c.same) { console.error(`${id} usa lo stesso file di ${c.same}: fissa quello`); process.exit(1); }
  const res = await fetch(`https://api.github.com/repos/${c.repo}/releases?per_page=30`, { headers: { 'user-agent': 'chess-gui' } });
  if (!res.ok) { console.error(`GitHub ha risposto ${res.status}`); process.exit(1); }
  const all = (await res.json() as Release[]).filter(r => tag ? r.tag_name === tag : !r.prerelease && !r.draft);
  // Per ogni sistema la release giusta può essere diversa (Leela per macOS esce a parte).
  const keep = new Map<string, Release>();
  for (const b of c.builds) for (const key of Object.keys(b.assets)) {
    const [platform, arch] = key.split('-');
    const p = pickAssets(b, all.map(r => ({ ...r, prerelease: false })), { platform, arch, flags: null });
    if (!p) { console.error(`  ${id} ${key}: nessun file`); continue; }
    const r = keep.get(p.tag) ?? { tag_name: p.tag, draft: false, prerelease: false, assets: [] };
    for (const a of p.assets) if (!r.assets.some(x => x.name === a.name)) r.assets.push({ name: a.name, size: a.size, digest: a.digest, browser_download_url: a.browser_download_url });
    keep.set(p.tag, r);
  }
  if (!keep.size) { console.error(`${id}: niente da fissare`); process.exit(1); }
  for (const a of [...keep.values()].flatMap(r => r.assets)) if (!a.digest) {
    const f = await fetch(a.browser_download_url, { headers: { 'user-agent': 'chess-gui' } });
    if (!f.ok) { console.error(`${a.name}: il server ha risposto ${f.status}`); process.exit(1); }
    const body = Buffer.from(await f.arrayBuffer());
    if (body.length !== a.size) { console.error(`${a.name}: scaricato incompleto`); process.exit(1); }
    a.digest = `sha256:${createHash('sha256').update(body).digest('hex')}`;
    console.log(`  ${a.name}: firma calcolata qui`);
  }
  tested[id] = all.flatMap(r => keep.get(r.tag_name) ?? []);
  console.log(`${id}: ${tested[id].map(r => r.tag_name).join(', ')}`);
}
writeFileSync(file, JSON.stringify(tested, null, 1) + '\n');
