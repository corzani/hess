/**
 * The app's version, written in five files that must agree.
 *   node scripts/version.ts            the current one
 *   node scripts/version.ts next       the next minor (0.1.0 → 0.2.0): what the release branch publishes
 *   node scripts/version.ts set 0.2.0  writes it everywhere
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** 0.1.0 → 0.2.0, 1.4.2 → 1.5.0. */
export function nextMinor(v: string): string {
  const m = SEMVER.exec(v);
  if (!m) throw new Error(`not a version: ${v}`);
  return `${m[1]}.${Number(m[2]) + 1}.0`;
}

/** Replaces exactly one match, keeping the file's own layout; a file that changed shape is an error, not a silent skip. */
const once = (text: string, re: RegExp, to: string, file: string) => {
  const hits = text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))?.length ?? 0;
  if (hits !== 1) throw new Error(`${file}: expected one version, found ${hits}`);
  return text.replace(re, to);
};

/** Each file, and how to put the version in it. */
export const FILES: Record<string, (text: string, v: string) => string> = {
  'package.json': (t, v) => once(t, /^( {2}"version": )"[^"]*"/m, `$1"${v}"`, 'package.json'),
  'package-lock.json': (t, v) => {
    const j = JSON.parse(t) as { version: string; packages: Record<string, { version?: string }> };
    const root = j.packages[''];
    if (!root) throw new Error('package-lock.json: no root package');
    j.version = v; root.version = v;
    return JSON.stringify(j, null, 2) + '\n';
  },
  'src-tauri/tauri.conf.json': (t, v) => once(t, /^( {2}"version": )"[^"]*"/m, `$1"${v}"`, 'tauri.conf.json'),
  'src-tauri/Cargo.toml': (t, v) => once(t, /^(\[package\][^[]*?\nversion = )"[^"]*"/, `$1"${v}"`, 'Cargo.toml'),
  'src-tauri/Cargo.lock': (t, v) => once(t, /(\nname = "chess-gui"\nversion = )"[^"]*"/, `$1"${v}"`, 'Cargo.lock'),
};

export const current = (root: string) => (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;

export function setVersion(root: string, v: string) {
  if (!SEMVER.test(v)) throw new Error(`not a version: ${v}`);
  // All read and changed first: either every file gets the version or none does.
  // On Windows git may check files out with CRLF line ends: the patterns see LF, and the file keeps its own.
  const out = Object.entries(FILES).map(([f, put]) => {
    const text = readFileSync(join(root, f), 'utf8'), crlf = text.includes('\r\n');
    const next = put(crlf ? text.replace(/\r\n/g, '\n') : text, v);
    return [f, crlf ? next.replace(/\n/g, '\r\n') : next] as const;
  });
  for (const [f, text] of out) writeFileSync(join(root, f), text);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const [cmd, arg] = process.argv.slice(2);
  if (!cmd) console.log(current(root));
  else if (cmd === 'next') console.log(nextMinor(current(root)));
  else if (cmd === 'set' && arg) { setVersion(root, arg); console.log(arg); }
  else { console.error('usage: version.ts [next | set <x.y.z>]'); process.exit(1); }
}
