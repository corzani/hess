/**
 * The list the app reads to update itself (Tauri's latest.json), from the release's packages and their signatures.
 *   node scripts/latest-json.ts 0.9.0 out > out/latest.json
 * Each package must have its .sig beside it (npx tauri signer sign); a package without one is left out, so the app
 * never gets a package it cannot check.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Which installs each package updates: the key the updater looks for (os-arch-installer). Only copies the user owns
 *  update themselves: .deb and .rpm are system packages (they would need the password), and are only told. */
const KINDS: [RegExp, string][] = [
  [/_amd64\.AppImage$/, 'linux-x86_64-appimage'],
  [/_x64-setup\.exe$/, 'windows-x86_64-nsis'], [/_x64_[\w-]+\.msi$/, 'windows-x86_64-msi'],
];
export function latestJson(version: string, files: readonly { name: string; sig: string | null }[], repo = 'corzani/hess', date = new Date()) {
  const platforms = Object.fromEntries(files.flatMap(f => {
    const key = KINDS.find(([re]) => re.test(f.name))?.[1];
    return key && f.sig ? [[key, { signature: f.sig.trim(), url: `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(f.name)}` }]] : [];
  }));
  return { version, pub_date: date.toISOString(), platforms };
}

/** The packages anywhere under the folder, each with its signature (or null). The CI's downloaded artifacts keep their
 *  folders (out/bundle/appimage/…), so the search goes into subfolders. */
export function packagesIn(dir: string): { name: string; path: string; sig: string | null }[] {
  const sig = (p: string) => { try { return readFileSync(p + '.sig', 'utf8'); } catch { return null; } };
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile() && !e.name.endsWith('.sig'))
    .map(e => { const path = join(e.parentPath, e.name); return { name: basename(path), path, sig: sig(path) }; });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [version, dir] = process.argv.slice(2);
  if (!version || !dir) { console.error('usage: latest-json.ts <version> <folder>'); process.exit(1); }
  const out = latestJson(version, packagesIn(dir), process.env.GITHUB_REPOSITORY);
  if (!Object.keys(out.platforms).length) { console.error('no signed package'); process.exit(1); }
  console.log(JSON.stringify(out, null, 2));
}
