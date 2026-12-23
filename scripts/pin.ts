/**
 * Pins in core/tested.json the version the app normally installs.
 *   npm run pin -- stockfish            latest stable
 *   npm run pin -- stockfish@sf_20      a given one
 * First try it from the app ("Try …"): here you declare it good for everyone.
 * If the project does not publish a file's SHA-256, it is computed here by downloading it:
 * the app then installs only a file identical to the tested one.
 * Fairy-Stockfish (the app's fork, see core/catalog.ts) also brings the rules: ffish.js, ffish.wasm and ffish.d.ts of the
 * same release are pinned with it and copied into vendor/ffish-es6/, so the page's rules are the engine's code.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { FFISH_FILES } from './ffish-files.ts';
import { ENGINES, pickAssets, type Release } from '../core/catalog.ts';

const file = new URL('../core/tested.json', import.meta.url);
const tested = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Release[]>;
const args = process.argv.slice(2);
if (!args.length) { console.error(`Name an engine: ${ENGINES.map(e => e.id).join(', ')}`); process.exit(1); }
for (const arg of args) {
  const [id = '', tag] = arg.split('@');
  const c = ENGINES.find(e => e.id === id);
  if (!c) { console.error(`Unknown engine: ${id}`); process.exit(1); }
  if (c.same) { console.error(`${id} uses the same file as ${c.same}: pin that one`); process.exit(1); }
  const res = await fetch(`https://api.github.com/repos/${c.repo}/releases?per_page=30`, { headers: { 'user-agent': 'chess-gui' } });
  if (!res.ok) { console.error(`GitHub answered ${res.status}`); process.exit(1); }
  const all = (await res.json() as Release[]).filter(r => tag ? r.tag_name === tag : !r.prerelease && !r.draft);
  // The right release may differ per system (Leela for macOS comes out separately).
  const keep = new Map<string, Release>();
  for (const b of c.builds) for (const key of Object.keys(b.assets)) {
    const [platform = '', arch = ''] = key.split('-');
    const p = pickAssets(b, all.map(r => ({ ...r, prerelease: false })), { platform, arch, flags: null });
    if (!p) { console.error(`  ${id} ${key}: no file`); continue; }
    const r = keep.get(p.tag) ?? { tag_name: p.tag, draft: false, prerelease: false, assets: [] };
    for (const a of [...p.assets, ...p.beside]) if (!r.assets.some(x => x.name === a.name)) r.assets.push({ name: a.name, size: a.size, digest: a.digest, browser_download_url: a.browser_download_url });
    keep.set(p.tag, r);
  }
  if (!keep.size) { console.error(`${id}: nothing to pin`); process.exit(1); }
  for (const a of [...keep.values()].flatMap(r => r.assets)) if (!a.digest) {
    const f = await fetch(a.browser_download_url, { headers: { 'user-agent': 'chess-gui' } });
    if (!f.ok) { console.error(`${a.name}: the server answered ${f.status}`); process.exit(1); }
    const body = Buffer.from(await f.arrayBuffer());
    if (body.length !== a.size) { console.error(`${a.name}: incomplete download`); process.exit(1); }
    a.digest = `sha256:${createHash('sha256').update(body).digest('hex')}`;
    console.log(`  ${a.name}: signature computed here`);
  }
  const pinned = all.flatMap(r => keep.get(r.tag_name) ?? []);
  if (id === 'fairy') {
    const [r, ...more] = pinned, from = all.find(x => x.tag_name === r?.tag_name);
    if (!r || more.length || !from) { console.error('fairy: engine and rules must come from a single release'); process.exit(1); }
    for (const name of FFISH_FILES) {
      const a = from.assets.find(x => x.name === name);
      const sum = /^sha256:([0-9a-f]{64})$/.exec(a?.digest ?? '')?.[1];
      if (!a || !sum) { console.error(`fairy: ${name} missing or unsigned in ${r.tag_name}`); process.exit(1); }
      const f = await fetch(a.browser_download_url, { headers: { 'user-agent': 'chess-gui' } });
      const body = Buffer.from(await f.arrayBuffer());
      if (!f.ok || createHash('sha256').update(body).digest('hex') !== sum) { console.error(`fairy: ${name} does not match its SHA-256`); process.exit(1); }
      writeFileSync(new URL(`../vendor/ffish-es6/${name}`, import.meta.url), body);
      r.assets.push({ name: a.name, size: a.size, digest: a.digest, browser_download_url: a.browser_download_url });
      console.log(`  ${name} → vendor/ffish-es6/`);
    }
  }
  tested[id] = pinned;
  console.log(`${id}: ${pinned.map(r => r.tag_name).join(', ')}`);
}
writeFileSync(file, JSON.stringify(tested, null, 1) + '\n');
